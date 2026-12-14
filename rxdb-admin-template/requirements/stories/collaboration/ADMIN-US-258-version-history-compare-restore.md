---
id: ADMIN-US-258
title: 版本历史、对比与恢复
status: Done
priority: Medium
epic: ADMIN-EPIC-008
created: 2026-11-29
updated: 2026-12-08
tags: [admin, history, compare, restore, collaboration]
dependsOn:
  [
    ADMIN-US-213,
    ADMIN-US-230,
    ADMIN-US-231,
    ADMIN-US-235,
    ADMIN-US-242,
    ADMIN-US-249,
    ADMIN-US-250,
    ADMIN-US-227,
    ADMIN-US-237
  ]
capabilities: [rxdb:US-306, rxdb:US-307, rxdb:US-308, rxdb:US-320, rxdb:US-314]
---

# 用户故事：版本历史、对比与恢复

## 作为/我想要/以便

**作为** 想弄清数据怎么变成现在这样、或要找回旧数据的工作台成员
**我想要** 按时间看主干和分支的每个版本改了什么，任选两个版本对比，并把主干某个旧版本的样子恢复成我的修改
**以便** 改错了能回去，而且历史一行不少，恢复出来的内容照样经过推送与合并

## 背景

- **D-25、D-26 改写（2026-12-01）**：删去直接推送版本的呈现（「〈推送说明〉 · 直接推送」、`implicit` 标记与待拉取读取函数的替换），主干上的版本一律写作「合并：〈变更请求标题〉」、只标合并人，无需审核时一键「合并到主干」（[ADMIN-US-262](ADMIN-US-262-one-step-submit-request-merge.md)）产生的版本同样如此；本故事另交付「我的修改」页（[ADMIN-US-231](ADMIN-US-231-sync-center.md)）的「历史」页签：待拉取的版本、本分支的版本与主干的版本，取代同步中心的待拉取清单（D-26 第 5 项，新增 AC#12）；[ADMIN-US-275](ADMIN-US-275-squash-merge-single-parent-main.md) 交付后每次合并在主干上只写一个单父版本，来源分支的版本不进入主干的祖先链，「来自哪条分支」与分支上的版本经变更请求记下的来源分支与合并时的来源头追溯，升级前的双父合并版本照常呈现；历史页地址为站点根下的 `/history`；「空间」读作工作台。依据 [D-25](../../decisions.md#d-25废除空间统一进共享工作台取消直接推送以压缩合并进入主干)、[D-26](../../decisions.md#d-26外壳减负顶栏只留全局入口分支进底部状态栏推送与拉取合成一个按钮修改独立成页)、[C12](../../collaboration-contract.md#c12统一工作台主干写入与压缩合并)，处置见[改动清单](../../plans/unified-workbench-tasks.md)。
- 交付阶段：阶段 5，顺序与出口见[计划](../../plans/sync-workbench-redesign-tasks.md#分阶段交付)；归属 [ADMIN-EPIC-008](../../epics/ADMIN-EPIC-008.md)。
- 承接的旧验收：ADMIN-US-213 AC#7（时间线呈现）。旧故事保持 Done 留档，本故事交付时在对应旧 AC 旁注明接替关系。[ADMIN-US-213](ADMIN-US-213-history-audit-restore.md) AC#4 的落点（恢复另开一条新分支）保留、只改称呼；AC#3（只有查看权不能恢复）、AC#5（恢复出来的内容重新推送、审核、合并）、AC#6（跨工作区隔离，服务端照旧按工作区校验）继续有效。合并版本的形状由 ADMIN-US-275 接替。
- 现状（时间线）：「历史与审计」分区只列主干。协作包（`rxdb-admin-template/packages/collaboration/src/`，本节路径同此前缀）的 `client/history-view.ts` 的 `historyView()` 每行是版本说明（服务端合并时写成「Merge」加变更请求标题，`server/governance.ts` 的 `mergeCommit()`）、合并人、时间与短标识，看不出来自哪条分支、改了几条记录。分支上的版本只能进到某条变更请求里看（`client/commit-history.ts` 的 `HistoryBranch` 只有主干与某条变更请求两种）。没有任意两个版本的对比。
- 现状（恢复）：`client/controller.ts` 的 `restoreVersion()` 先向服务端登记一条新任务（`createTask()` 发 `task` 命令），再在它的本机分支上调用平台 `restore()`（`client/team-tasks.ts` 的 `restore()`）。所以恢复必须联网；目标与当前主干相同、或被平台拒绝时，云端也会留下一条空任务，而且今天删不掉。
- 为什么要变：D-16 之后保存即有分支、首次推送才在云端登记，恢复因此可以是纯本机动作，结果是一条仅在此设备的新分支；C09 规定恢复旧版本只产生一条新分支上的未推送修改，不移动主干头、不删除历史；C08 的功能权限表规定浏览历史需要 read、恢复到某个版本需要 edit。规则见[共享契约的下一版规则](../../collaboration-contract.md#下一版规则)的 C08、C09 与 [D-14～D-24](../../decisions.md#d-14单一数据通道) 中的 D-16。
- 与相邻故事的分工：审计时间线从这一页拆出去归 [ADMIN-US-259](ADMIN-US-259-space-audit-log.md)。分支页上单条分支的「查看改动」归 [ADMIN-US-253](ADMIN-US-253-branch-management.md)、[ADMIN-US-254](ADMIN-US-254-team-branches-transfer.md)；本故事的历史页可以切到任一条已推送的分支看它的版本。「我的修改」页的页面框架、修改页签、需要处理与最近活动归 ADMIN-US-231、[ADMIN-US-232](ADMIN-US-232-needs-attention-divergence-uncertain-session.md)，本故事只交付它的历史页签。

## 范围边界

### In Scope

- 「历史」页（`/history`）的主干时间线：新的在上；每行有版本说明（写作「合并：〈变更请求标题〉」）、合并人、来自哪条分支（经变更请求追溯）、时间、改了几条记录
- 「我的修改」页的「历史」页签：待拉取的版本（标明尚未拉取）、本分支的版本与主干的版本三组，行的写法与历史页相同，可展开逐字段改动、跳到历史页的同一行
- 版本的写法处处一致：历史页签、拉取摘要、合并后的结果提示、历史页与审计页（[ADMIN-US-259](ADMIN-US-259-space-audit-log.md)）都经 `versionLabel()`，不分页面区别对待
- 展开一个版本：逐字段的改前与改后；只读查看这个版本的完整数据
- 标出此设备尚未拉取的主干版本
- 分支的版本列表：把位置从主干切到任一条已推送的分支（我的或同事的，含已归档、已合并与已被接替的）
- 两个版本的对比：同一列表里任选两个，按实体、记录、字段呈现净差异
- 恢复到主干上的某个版本：差异成为一条新分支上的未推送修改；确认框写明会撤销其后几个版本的改动
- 不能恢复时的原因与出路：尚未拉取、没有可恢复的改动、分支上的版本、数据模式不认识
- 未保存输入的拦截、多标签页跟随、恢复失败不留半成品
- 离线：已加载的历史可读，恢复对此设备已有的版本可用

### Out of Scope

- 改写或删除历史、直接把主干头移回旧版本：不提供（C06、C09）
- 只撤销某一个版本的改动而保留其后的版本：平台没有这种操作，不在本轮；恢复是整体回到那个版本的样子
- 只恢复选中的几条记录：不在本轮；恢复后可以在「我的修改」页查看全部修改并整体放弃（[ADMIN-US-231](ADMIN-US-231-sync-center.md)）
- 直接推送版本的单独写法（「〈推送说明〉 · 直接推送」）与识别它的 `implicit` 标记：D-25 取消直接推送（ADMIN-US-261 不交付），不做
- 「我的修改」页的修改页签、需要处理与最近活动：ADMIN-US-231、ADMIN-US-232
- 合并命令改为压缩合并、升级前合并版本的读面核实：[ADMIN-US-275](ADMIN-US-275-squash-merge-single-parent-main.md)；本故事的读法对单父与双父两种合并版本都成立
- 恢复到分支上的版本、从分支上的版本新建分支：不提供（C09：分支的起点必须在主干第一父链上）
- 审计日志的页面、可读文案与筛选（ADMIN-US-259）；本故事不动现有的审计时间线
- 分支页上的改名、归档、删除与单条分支的「查看改动」（ADMIN-US-253、ADMIN-US-254）
- 接替关系的登记与「更新前的历史」的数据（[ADMIN-US-256](ADMIN-US-256-update-branch-local-or-unreviewed.md)、[ADMIN-US-257](ADMIN-US-257-succeed-reviewed-branch-with-trace.md)）；本故事只在分支的版本列表顶部给出它的入口
- 恢复之后的推送、送审与合并（ADMIN-US-229、[ADMIN-US-262](ADMIN-US-262-one-step-submit-request-merge.md)、[ADMIN-US-263](ADMIN-US-263-single-screen-review-merge-checklist.md)）
- 离线冷启动时读取历史：不做，时间线来自云端

### 前置的平台能力

- 已有并直接使用：`workingTree.restore()` 把业务表恢复成第一父链上某个版本的数据，差异成为未提交改动，不移动分支头（[US-307](../../../../requirements/stories/collaboration/US-307-restore-session.md)、[US-320](../../../../requirements/stories/collaboration/US-320-discard-restore-projection.md)）；`workingTree.createBranchFromCommit()` 在主干历史上的某个版本处建分支（[US-314](../../../../requirements/stories/collaboration/US-314-writable-worktrees.md) 阶段 A）；history 插件的 `switchBranch()`、`removeBranch()` 与 `resetSessionState()`。
- 不使用 `versionManager.compareBranches()`（平台 US-312）：它对比的是两条本机分支此刻的状态，不是两个版本；同事的分支也不在本机。两个版本的对比读云端的版本链与改动，由协作包推导。

## 验收标准

| #   | 前置条件                                                                                                                                                                                                                | 操作                                                                                                                                         | 预期结果                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | 状态 |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 我是只读成员。主干有 3 个此设备尚未拉取的版本，都由合并产生：一次来自乙的分支「调价」，由甲合并，改了 2 条记录；一次是丁在主干保护为无需审核时对自己的分支一键「合并到主干」，删了 1 条记录；另一次是普通的变更请求合并 | 打开「我的修改」页的「历史」页签查看待拉取清单；点拉取并查看拉取摘要；从侧栏进入「历史」；展开「调价」那一行，再点「查看这个版本的完整数据」 | 待拉取清单、拉取摘要与历史页对这 3 个版本的标题与人物写法相同：三版都写作「合并：〈变更请求标题〉」并标合并人（一键合并那一版的合并人是丁），没有「直接推送」字样，三处都没有英文的版本说明前缀。历史页三行、新的在上，每行写明合并人、来自哪条分支（可点到该分支与变更请求）、时间与改了几条记录。展开后按实体、记录、字段列出改前与改后；完整数据只读。页面上没有改写或删除历史的入口；每页 50 行，更早的经「加载更早的版本」读取 （「从侧栏进入历史」与历史页的呈现由 ADMIN-US-276 AC#3 接替：历史并进「我的修改」页的历史页签，每行的来源与记录数在版本详情里）                                                                         | ✅   |
| 2   | 我的分支 X 已推送 3 个版本；同事的分支 P 已推送 2 个版本；另有一条已合并的分支 M                                                                                                                                        | 在历史页把位置从「主干」依次切到 X、P、M；再打开带分支标识的历史地址                                                                         | 每条分支只列它自己的版本（X 为 3 行，P 为 2 行），新的在上，每行有版本说明、作者、时间与改了几条记录，可展开逐字段改动；不混入主干的版本。分支上的行恢复入口停用，并写明只能恢复到主干上的版本。带分支标识的地址直接停在那条分支 （按位置查看别的分支由 ADMIN-US-276 AC#3、AC#4 接替：历史只看当前分支，别的分支在分支页的「查看改动」里看）                                                                                                                                                                                                                                                                                                | ✅   |
| 3   | 主干版本依次为 V1、V2、V3：V2 把记录 r 的价格从 100 改成 120，并新增记录 s；V3 把 r 的价格改回 100，并改了 r 的名称。分支 X 上有两个版本，后一个把前一个改过的字段改回原值                                              | 在主干时间线勾选 V1 与 V3 后点「对比」；再对比 V2 与 V3；在分支 X 的版本列表里勾选它的两个版本对比                                           | V1 对 V3：按实体、记录、字段呈现从较早到较晚的净差异，r 只有名称一项、价格不出现，s 为新增。V2 对 V3：r 的价格 120 到 100 与名称变化。X 的两个版本之间被改回的字段不出现。页面写明哪个是较早的版本，勾选顺序不影响方向；一次只能选同一列表里的两个版本；只用键盘可以勾选两个版本并点「对比」，读屏读出已选几个版本。对比不产生任何修改，↑N 与当前分支不变。另在组件层把上限调小，对比净差异超过上限的两个版本：写明差异超过上限、请选更近的两个版本，不显示部分结果                                                                                                                                                                         | ✅   |
| 4   | 我是编辑者，停在分支 A 上，有 2 项未推送修改。主干版本 V1、V2、V3 都已拉取，V1 与 V3 之间的净差异是 3 条记录。另一场景：云端主干还有 1 个此设备尚未拉取的版本                                                           | 对 V1 点「恢复到此版本」：先取消一次，再确认；随后切回 A                                                                                     | 确认框写明：会新建一条分支、会撤销 V1 之后 2 个版本带来的改动、不改动主干与当前分支、不会自动推送；另一场景里还写明此设备的主干落后 1 个版本，并给出先拉取的入口。取消后零变化。确认后位置切到新分支，名称是「恢复到」加 V1 在时间线上的标题、可改名，状态为「仅在此设备」；结果提示写明新分支名、3 项修改与下一步是推送。实体页的数据等于 V1 时的数据，↑3，「我的修改」页的修改页签正是这 3 条记录。切回 A，2 项修改都在。主干头、时间线与云端没有变化                                                                                                                                                                                     | ✅   |
| 5   | 分四种情形：目标版本在云端主干上，此设备尚未拉取；目标就是此设备主干的最新版本；目标是分支上的版本；目标版本里有本应用的数据模式不认识的实体或字段                                                                      | 逐一尝试恢复                                                                                                                                 | 尚未拉取：该行标明「尚未拉取到此设备」，恢复入口提示先拉取并给出拉取入口。最新版本：恢复入口停用，读屏读出这就是此设备主干的最新版本、没有需要恢复的改动。分支上的版本：入口停用并写明原因。数据模式不认识：被拒并写明这个版本含有本应用不认识的数据，出路是改选其他版本，或在应用更新后再试。四种情形都不留下新分支与任何修改，当前位置与 ↑N 不变                                                                                                                                                                                                                                                                                          | ✅   |
| 6   | 同一浏览器开着两个工作台的标签页。分三种情形：本页表单有未保存输入；两页都没有未保存输入；恢复写入本机时被平台拒绝                                                                                                      | 在本页对一个主干旧版本点恢复并确认                                                                                                           | 有未保存输入：被拦下并定位到表单，没有新分支。正常情形：恢复期间另一个标签页显示进行中，结束后不刷新即跟到新分支，↑N 相同。被拒绝：回到恢复前的分支，不留下新分支，提示原因并可重试，原分支的修改都在                                                                                                                                                                                                                                                                                                                                                                                                                                       | ✅   |
| 7   | 设备离线。分两个场景：离线前已打开历史页并加载了第一页；离线冷启动后第一次打开历史页                                                                                                                                    | 浏览时间线；展开一个离线前没展开过的版本；点「加载更早的版本」与「对比」；对一个此设备已有的主干旧版本点恢复                                 | 前一场景：已加载的行保留可读，并标明离线与读取时间；没读过的改动、加载更早与对比的入口保留、可聚焦，读屏读出需要联网；恢复照常完成，结果是一条仅在此设备的分支，联网后不自动推送。后一场景：页面写明历史需要联网读取，不用空列表表示没有历史                                                                                                                                                                                                                                                                                                                                                                                                | ✅   |
| 8   | 一名只读成员与一名审核者，都没有编辑权；另有一个不是工作台成员的账号                                                                                                                                                    | 前两人打开历史页、展开版本并做一次对比；再绕过界面，以各自的有效会话直接调用登记分支与上传版本的命令；第三个账号直接调用工作台的历史读取函数 | 浏览、展开与对比都可用，页面上没有恢复入口。登记与上传都被服务端拒绝，云端没有新分支与新版本，主干不变。第三个账号读不到任何版本、改动或计数                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | ✅   |
| 9   | 我是编辑者，主干版本 V1 已拉取；我已对 V1 恢复过一次，得到一条仅在此设备、尚未改动的恢复分支                                                                                                                            | 再对 V1 恢复一次；在第二条恢复分支上另改 1 项并保存，然后推送；切回第一条恢复分支，在「我的修改」页把它的修改全部放弃                        | 第二条恢复分支的名称在第一条的名称末尾加序号，两条不重名。恢复之后继续编辑不受影响：保存成功，推送照常可用、没有任何错误提示，推送后这条分支为已推送，恢复产生的修改与新改的那项都在云端。第一条放弃全部修改后位置回到「主干」，这条分支不再出现在分支菜单与分支页里                                                                                                                                                                                                                                                                                                                                                                        | ✅   |
| 10  | 我停在分支 A 上，有 2 项未推送修改；用例注入点让恢复停在新分支已建好、已切过去、尚未登记进本机记录的那一步                                                                                                              | 对一个主干旧版本点恢复并确认，停住时关闭标签页；重新打开工作台                                                                               | 重开后位置回到 A，2 项修改都在，↑N 为 2；分支菜单、分支页与「我的修改」页里都没有那条未完成的恢复分支，本机库里也不留下它；随后可以重新恢复，结果同第 4 条                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | ✅   |
| 11  | 三端（Angular / React / Vue），两个账号                                                                                                                                                                                 | 运行同一份历史、对比与恢复用例（含「我的修改」页的历史页签），界面语言中文与英文各一遍                                                       | 行内容、对比结果、确认框文案、停用原因、testid 与结果一致；没有未翻译的文字；任一端缺入口即失败                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | ✅   |
| 12  | 我是编辑者，停在已推送的分支 X 上：此设备上有 X 的 2 个版本，另有 1 项未推送修改；云端主干有 2 个此设备尚未拉取的版本，X 在云端另有 1 个我在另一台设备推送、此设备尚未拉取的版本；另一次停在「主干」位置                | 打开「我的修改」页，切到「历史」页签；展开一个待拉取的主干版本，再点「在历史页查看」；回到页签后拉取，再看一次；在「主干」位置打开同一页签   | 页签分三组：待拉取（3 个版本，主干 2 个、本分支 1 个，组上的数字等于 ↓N，各行标明尚未拉取）、本分支 X 的版本（此设备上已有的 2 个，标作者）、主干的版本（写作「合并：〈变更请求标题〉」，标合并人）；每行的说明、人物与时间和历史页同一行的写法相同。展开后按实体、记录、字段列出改前与改后，只读；页签里没有恢复入口，「在历史页查看」跳到历史页的同一行。拉取完成后待拉取一组写明已是最新，原来的 3 个版本分别出现在本分支与主干两组的顶部，修改页签里那 1 项未推送修改不受影响。在「主干」位置只有待拉取与主干两组 （「在历史页查看」与「页签里没有恢复入口」由 ADMIN-US-276 AC#3、AC#5 接替：历史页签就是版本历史，对比与恢复都在这里） | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据（三步都已实现，单测与真库集成测试通过；三端浏览器用例 `e2e/shell/version-history.spec.ts` 已在真栈三端运行通过（react/angular/vue，中文与英文各一遍））：交付时按 AC 编号补测试文件与复验命令，三端各有同层证据。AC#8 的绕过界面调用与非成员读取在真栈（Supabase 加命令入口）上断言；AC#10 的中途关闭用浏览器层的注入点，不用单测代替。下文未带前缀的路径相对协作包 `rxdb-admin-template/packages/collaboration/`。

- AC#1 ✅：`src/client/history-view.spec.ts`「版本历史、对比与恢复（ADMIN-US-258）」的行内容（「合并：〈标题〉」、合并人、来自分支、时间、改了几条记录、尚未拉取标记与 `data-pulled`）、展开才生成改动表与可再展开的只读完整数据、可点到来源分支与变更请求；`src/client/version-facts.spec.ts`（记录数与来源按一批读、没有的按 0 与 null、失败不重试、重置）；`src/client/controller.spec.ts`「历史行的两项（ADMIN-US-258 AC#1）」；`src/reader.spec.ts`「版本历史的读取（ADMIN-US-258）」；读取函数 `admin_commit_change_counts`（迁移 `supabase/migrations/202612030258_commit_change_counts.sql`）在真库上 `src/server/read-projections.integration.spec.ts`「ADMIN-US-258 version history reads」（按记录去重计数、只读成员可读、被移出成员与非成员与另一应用拒绝、跨工作区为空、至多 100 个标识；来源经合并预览找回分支）。浏览器用例「只读成员看主干历史（AC#1、AC#8）」已写，三端运行通过（react/angular/vue，中文与英文各一遍）。
- AC#2 ✅：`history-view.spec.ts` 的位置选择器（主干与全部已登记分支、换位置写进地址、分支位置只列它自己的版本、恢复入口停用并写明原因）；`src/client/commit-history.spec.ts` 按分支标识的缓存键；`controller.spec.ts`「历史页的读取（ADMIN-US-258 AC#2、AC#3）」（团队页之外的同事分支按读到的头与起点列版本）；`read-projections.integration.spec.ts` 的分支清单不按所有者过滤。浏览器用例「分支的版本（AC#2、AC#3）」已写，三端运行通过（react/angular/vue，中文与英文各一遍）。
- AC#3 ✅：`src/derive.spec.ts`「两个版本之间的净差异（ADMIN-US-258 AC#3）」（V1/V3 只剩名称、价格不出现、s 为新增；V2/V3；分支上改了又改回；超过上限与不在同一条历史上被拒）；`history-view.spec.ts` 的勾选、方向、勾满停用、读屏读出已选几个、对比上限的提示；`controller.spec.ts` 的分支对比从起点推导、离线拒绝；真库 `read-projections.integration.spec.ts` 的分支对比。浏览器用例「对比与恢复（AC#3、AC#4、AC#5）」（只用键盘勾选与对比）与「分支的版本」已写，三端运行通过（react/angular/vue，中文与英文各一遍）。
- AC#4 ✅：`src/client/team-tasks.spec.ts`「恢复到主干上的某个版本：纯本机……（ADMIN-US-258 步骤三）」（在本机主干头建分支、系统起名、修改是目标与本机主干头之间的差异、原分支修改都在）；`controller.spec.ts`「恢复到主干上的某个版本（ADMIN-US-258 AC#4、AC#5）」（不发云端命令、提示写明新分支名、条数与下一步）；`history-view.spec.ts` 的确认框（会新建、会撤销其后几个版本、不改动主干、不自动推送、落后时写明并给出先拉取、取消零变化）。浏览器用例「对比与恢复」已写，三端运行通过（react/angular/vue，中文与英文各一遍）。
- AC#5 ✅：`team-tasks.spec.ts` 的「没有可恢复的改动……目标不在本机主干的历史里：零变化」；`controller.spec.ts` 的最新版本与侧枝被拒、`restoreRejections` 的新词汇（含数据模式不认识）；`history-view.spec.ts` 的最新、尚未拉取（带拉取入口）、分支上的版本三种停用。浏览器用例覆盖尚未拉取、最新与分支上的版本三种；数据模式不认识的一种只在单测层（见出入）。
- AC#6 ✅：`team-tasks.spec.ts`「恢复写入本机时出错：回到原分支、删掉新分支……可以重试」；未保存输入被拦下沿用 `assertSaved()`（`controller.spec.ts` 的恢复被未保存输入拦下）与 `history-view.ts` 的焦点回到表单。浏览器用例「两个标签页（AC#6）」已写（注入点抛错一次、停住时另一个标签页显示进行中、放行后跟随），三端运行通过（react/angular/vue，中文与英文各一遍）。
- AC#7 ✅：`history-view.spec.ts` 的「离线：已加载的行照常可读……恢复照常可用」与「离线且第一页还没读到：写明历史需要联网读取」；离线冷启动由 ADMIN-US-239 的 `space-online-required` 承接。浏览器用例「离线（AC#7）」已写，三端运行通过（react/angular/vue，中文与英文各一遍）。
- AC#8 ✅：`history-view.spec.ts` 的没有编辑权时恢复入口隐藏、浏览与对比照常；非成员读不到计数与改动在真库 `read-projections.integration.spec.ts` 上断言。浏览器用例「只读成员看主干历史」里只读成员与审核者以有效会话直接发登记分支与上传版本，经 `expectForbidden()` 在真栈上断言 403 与云端不变，非成员读 `admin_commits`、`admin_commit_change_counts`、`admin_commit_changes` 都为空，三端运行通过（react/angular/vue，中文与英文各一遍）。
- AC#9 ✅：`team-tasks.spec.ts` 的再恢复一次加序号、「恢复之后继续编辑……全部放弃后回到「主干」、不再列出」。浏览器用例「再恢复一次（AC#9）」已写，三端运行通过（react/angular/vue，中文与英文各一遍）。
- AC#10 ✅：`src/client/task-ledger.spec.ts` 的恢复进行中标记；`team-tasks.spec.ts`「新分支已建好、已切过去、尚未登记进本机记录时被打断……」（注入点 `restore-switched`）。浏览器用例「恢复途中关闭标签页（AC#10）」已写，三端运行通过（react/angular/vue，中文与英文各一遍）。
- AC#11 ✅：历史页、对比与确认框、「我的修改」页的历史页签都是协作包里的一份原生 DOM，三端共用；词条 55 条进 `src/messages.ts`（`src/messages.spec.ts` 门禁通过）；浏览器用例三端同一份，AC#1、AC#3～#5、AC#12 带 `@bilingual`，三端运行通过（react/angular/vue，中文与英文各一遍）。
- AC#12 ✅（无分叉与分叉两种情形各有浏览器用例，按 D-30 只在 React 上验收）：`src/client/my-changes.spec.ts` 的历史页签两条（本分支与主干两组、行渲染与历史页同一个、「在历史页查看」带版本标识；「主干」位置只有主干一组、仅在此设备的分支写明推送后才有云端版本）；`history-view.spec.ts` 的按地址定位。浏览器用例「「我的修改」页的历史页签（AC#12）」已三端运行通过（react/angular/vue，中文与英文各一遍）。偏差：AC 预期里「拉取后待拉取一组写明已是最新、原来的 3 个版本分别出现在两组的顶部」按无分叉的情形写——本机在 X 上有未推送修改、X 又在另一台设备多了新版本时是真分叉，拉取只落地主干版本，X 的新版本留在待拉取并进「需要处理」（另存为新分支 / 放弃本机修改并跟上，ADMIN-US-232），未推送的 1 项不受影响；浏览器用例按此断言。已拍板保持现状：AC 预期不改写，按无分叉的情形理解，分叉时的行为以本偏差为准。 无分叉的情形另有用例：`e2e/shell/version-history.spec.ts` 的「「我的修改」页的历史页签，没有分叉时拉取（AC#12 的无分叉情形）……」——X 在另一台设备多 1 个版本、主干多 2 个、本机没有未推送修改时，待拉取一组 3 行，组上的数字与顶栏 ↓N 都是 3；拉取之后写明「已是最新」，X 的新版本出现在本分支组的顶部，主干两个版本按新到旧出现在主干组的顶部，没有需要处理的条目；在 GitHub Actions「Admin React e2e」运行 47688127448 的 `react`、`react-en` 两个项目通过。AC 预期里「修改页签里那 1 项未推送修改不受影响」由分叉情形的用例承担（同一运行同样通过），两条用例合起来按已拍板的理解覆盖 AC#12。

D-32 之后历史并进「我的修改」页的历史页签（[ADMIN-US-276](ADMIN-US-276-github-style-collaboration-pages.md)）：上面引用的 `history-view.spec.ts` 里的勾选与对比、恢复确认框、三种停用原因、离线、按地址定位与没有编辑权等用例搬进 `src/client/my-changes-history.spec.ts`，`history-view.spec.ts` 只留变更请求页等处共用的版本行与地址；位置选择器随 AC#2 的接替取消，`my-changes.spec.ts` 里「在历史页查看」一条随之改为在本页右栏看详情。

复验：协作包目录下 `npx vitest run --maxWorkers=2 src/client/history-view.spec.ts src/client/my-changes.spec.ts src/client/version-facts.spec.ts src/reader.spec.ts src/derive.spec.ts src/client/task-ledger.spec.ts src/client/content-cache.spec.ts src/client/commit-history.spec.ts src/messages.spec.ts`、`npx vitest run --maxWorkers=2 src/client/controller.spec.ts -t "ADMIN-US-258"`、`npx vitest run --maxWorkers=2 src/client/team-tasks.spec.ts -t "ADMIN-US-258"`、`npx vitest run -c vitest.integration.config.mts src/server/read-projections.integration.spec.ts`；浏览器用例经全栈入口集中运行。

与技术笔记的出入：

- 对比结果没有另建 `version-compare.ts`：对比面板写在 `client/history-view.ts` 里，净差异表就是 `diffTable()`（表头经新增的 `columns` 选项写「较早 / 较晚」，`diff-table.ts` 的语义不变）。版本行的记录数与来源另放 `client/version-facts.ts`，「我的修改」页的两组放 `client/my-changes-history.ts`。
- 对比的语义是「较早版本时的状态对较晚版本时的状态」。AC#3 里分支 X「两个版本、后一个把前一个改过的字段改回原值」时两者之间仍有差异（后一个的改动本身），用例改为三个版本（第二个改、第三个改回并改名），对比第一与第三个。
- 恢复的独占段沿用 `TeamTasks.guarded()` 的「切换」操作：另一个标签页的遮罩写「正在切换分支」，没有恢复专用的文字（`SpaceOperation` 另有故事在改）。
- 功能权限表里 `restore-version` 的命令仍只登记 `task`：恢复改为纯本机后，安全边界是推送时的登记与上传；加登记上传要在 `e2e/shell/role-bypass.spec.ts` 补一条探针，本故事的绕过界面负例写在新用例里（登记分支与带登记的上传）。
- AC#5「数据模式不认识」：全栈里造不出本应用不认识的实体或字段的主干版本（服务端按数据模式校验写入），只在 `controller.spec.ts`（提示）与平台的 `incompatible_schema` 结果上覆盖。
- 未做：已被接替的分支「更新前的历史」入口（随 ADMIN-US-256、ADMIN-US-257）；工作树占用下的停用（C11，原随 ADMIN-US-260；260 已撤回（[D-38](../../decisions.md#d-38撤回受阻的五条故事并归档)），不再需要）；一万条记录规模下恢复的耗时基准。
- 旧用例 `e2e/collaboration.spec.ts` 的两条恢复用例要改到新入口，改完之前这两条会失败：主流程那条恢复的是此设备主干的最新版本，现在入口停用，改为断言停用原因、再恢复更早的一个版本；「恢复历史版本」那条改点「恢复到此版本」并在确认框里确认，分支名与变更请求标题改为「恢复到 合并：第一版」。

## 交付阶段

| 步骤               | 内容                                                                                                           | 对应 AC                                              |
| ------------------ | -------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| 1 时间线与版本列表 | 每行新增的三项、记录数读取函数（一份迁移）、尚未拉取标记、位置选择器与分支的版本列表、「我的修改」页的历史页签 | AC#1、AC#2、AC#12；AC#7、AC#8 的浏览部分             |
| 2 两个版本的对比   | 净差异推导与对比面板                                                                                           | AC#3；AC#7、AC#8 的对比部分                          |
| 3 纯本机恢复       | 取代今天先登记云端分支再恢复的做法：确认框、新分支命名、失败回退、中途被打断的清理、多标签页跟随、离线恢复     | AC#4、AC#5、AC#6、AC#9、AC#10；AC#7、AC#8 的恢复部分 |

每一步都把对应用例补进 AC#11 的三端用例。三步可以分开合入，全部 AC 通过后故事才标 Done。

## 技术笔记

未带前缀的路径相对协作包源码 `rxdb-admin-template/packages/collaboration/src/`；以 `packages/`、`apps/`、`rxdb-admin-template/` 开头的是仓库根路径。

- **页面**。[ADMIN-US-237](ADMIN-US-237-space-switcher-routes-restore.md) 把「历史与审计」分区搬到站点根下的 `/history`（旧的 `/s/:空间/history` 重定向过来）。本故事改 `client/history-view.ts` 的 `historyView()` 里主干历史那一段；同一文件里的 `auditTimeline()` 不动，拆到单独的审计页由 ADMIN-US-259 做。
- **「我的修改」页的历史页签**。页面框架、页签切换与 `my-changes` 开头的页面标识由 ADMIN-US-231 交付，本故事交付「历史」页签的内容：待拉取一组读 ADMIN-US-230 的待拉取读取函数（取代同步中心的待拉取清单，行数等于 ↓N，C07「徽标数等于清单行数」），本分支一组读当前分支起点到分支头的版本（「仅在此设备」的分支没有云端版本，这一组为空并写明推送后才有），主干一组读主干时间线的第一页；三组的行都用历史页的同一个行渲染与 `versionLabel()`，「在历史页查看」带版本标识打开 `/history` 并定位到那一行。页签只读，没有对比与恢复入口；拉取、切换分支与更新分支之后按内核的 `round` 与 `branch` 重读。
- **时间线的数据仍读云端**。沿用 `reader.history()`（`admin_commit_history()` 沿第一父链分页，每页 50，`model.ts` 的 `historyPageSize`）与 `client/commit-history.ts` 的 `CommitHistory` 缓存。不改读本机：平台 `workingTree.listCommits()` 只读当前激活的分支，当前分支落后时读不到本机主干上较新的版本，也读不到同事的分支。主干根（建工作台时写下的根版本，说明是 `server/engine.ts` 的 `rootMessage`）不列出，沿用 `client/controller.ts` 的 `historyRange()` 以根为终点、不含根的读法。[ADMIN-US-275](ADMIN-US-275-squash-merge-single-parent-main.md) 交付后主干上的合并版本只有一个父（事务内读到的主干头），第一父链就是主干的全部版本；升级前写入的双父合并版本照旧沿第一父读，来源分支的版本都不进入主干时间线，两种形状读法相同。
- **每行多出来的三项**。来自哪条分支：版本元数据里已有合并预览标识（`CommitSummary.candidateId`），按标识分批读现有投影 `admin_candidates`、`admin_prs`、`admin_tasks` 即可（`reader.ts` 的 `byIds()`，每批 50 个），不新增服务端对象。行标题与人名复用 [ADMIN-US-230](ADMIN-US-230-explicit-pull-visible.md) 新增的 `client/format.ts` 的 `versionLabel()`（阶段 1 起 ADMIN-US-228 的历史分区已经用它）：服务端写下的说明是英文前缀「Merge 」加变更请求标题（`server/governance.ts` 的 `mergeCommit()`，服务端不改），界面写作「合并：〈变更请求标题〉」、人名标合并人；分支上的版本人名标作者。主干上的版本一律这样写（C12「词汇与计量」）：无需审核时一键「合并到主干」（[ADMIN-US-262](ADMIN-US-262-one-step-submit-request-merge.md)）同样建立变更请求，按同一写法呈现，不另设标记，`versionLabel()` 不加入参；历史页签、拉取摘要、合并后的结果提示、历史页与审计页的写法因此一致。压缩合并（ADMIN-US-275）之后，来源分支与合并时的来源头记在变更请求上：「来自哪条分支」按 `candidateId` → 合并预览 → 变更请求读出，不沿第二父去找；升级前的双父合并版本同样带 `candidateId`，两种形状读法相同。[ADMIN-US-259](ADMIN-US-259-space-audit-log.md) 的审计条目本身带变更请求标识，读 `admin_prs` 即可。改了几条记录：新增一个只读读取函数，入参是工作区与一批版本标识（不超过 100 个），返回每个版本改动的记录数（在 `admin_private.commit_changes` 上按版本数不同的记录），写法同 `admin_commit_exchange()`（`STABLE`、`SECURITY DEFINER`、`can_read` 判定、不可读返回 NULL、只授权给 `authenticated`）；不把改动下发到浏览器再数。已删除的分支仍要显示名称，依赖 ADMIN-US-253 让 `admin_tasks` 照常返回已删除的行。
- **「尚未拉取到此设备」**。以内核记下的本机主干头为准（ADMIN-US-230）：时间线上位于本机主干头那一行之上的行都是尚未拉取的版本，行上带标记（`data-pulled="false"`），恢复入口换成先拉取；本机主干头那一行的恢复入口直接停用，写明这就是此设备主干的最新版本、没有需要恢复的改动，不进入恢复流程。不用 ↓N 的主干部分去数行：时间线读取与 ↓N 重算不在同一时刻，中间进入主干的版本会让两者差一行。本机主干头离线时同样可知。
- **分支的版本列表**。`HistoryBranch` 增加按分支标识的一种；`controller.ts` 的 `historyRange()` 今天只认「团队页里已加载的变更请求的来源分支」，改为按分支标识读出云端分支头与起点（不在团队页窗口里的分支按标识补读）。范围是分支头到起点（不含）。位置选择是页面内的查看筛选，写在地址的查询参数里，与我当前所在的分支无关（ADMIN-US-237 规定当前分支不进地址，这里不冲突）。位置选择器列出工作台里全部已登记的分支（我的与同事的，含已归档、已合并与已被接替），按窗口读 `admin_tasks`、不按所有者过滤（今天 `reader.ts` 的 `team()` 只读本人的）；这段窗口读取与 ADMIN-US-253、ADMIN-US-254 的列表读取是同一个函数，先交付的故事实现，本故事因此不必等它们交付。接替分支（更新之后的那条）在列表顶部显示「更新前的历史」，指向被接替的原分支的版本列表（接替关系由 ADMIN-US-256、ADMIN-US-257 登记）；原分支自己的版本列表照常只读。
- **两个版本的对比**。`derive.ts` 新增一个函数：两个版本必须在同一条第一父链上（同一列表保证这一点；压缩合并之后分支上的版本不在主干链上，所以主干与分支的版本不能互相对比）；用 `admin_commit_path_page()`（按页读，每页至多 100 个版本）取较晚版本回到较早版本之间的版本，用 `admin_commit_changes()` 取它们改动到的记录标识，再用现有的 `sharedRecordsAt()`（主干）或 `taskRecordsAt()`（分支）只取这些记录在两个版本时的内容，交给 `changes.ts` 的 `diffRecords()`。中间改了又改回的字段因此不出现。渲染用 `client/diff-table.ts` 的 `changeTable()`，表头用「较早 / 较晚」（表头改为可传入由 ADMIN-US-231 完成）；[ADMIN-US-255](ADMIN-US-255-readable-diff-conflict-resolution.md) 交付后同一张表输出记录显示名与字段标签。净差异超过 10000 项（沿用协作包单个版本的上限，`records.ts` 的 `maxChanges`）时提示缩小范围，不显示不完整的结果。这段推导与 ADMIN-US-253、ADMIN-US-254 的「分支净改动」是同一个函数的两种入参。
- **恢复的步骤**（新增在 `client/team-tasks.ts`，取代 `controller.restoreVersion()` 里「先登记云端任务」的做法；全程不发云端请求）：
  1. 内核确认授权快照里有 `edit`、没有未保存输入；进入 ADMIN-US-250 的独占段（跨标签页锁加遮罩）。
  2. 记下当前分支；按 ADMIN-US-249 建工作分支的同样三步，`switchBranch(sharedBranchId)` 切到主干镜像，在它的头上 `createBranchFromCommit()` 建新分支，再切过去。先切到主干镜像是因为 `createBranchFromCommit()` 只接受当前分支历史里的版本，而当前分支落后时本机主干头不在它的历史里。
  3. 在新分支上取一次 `status()`，调用 `restore({ commitId }, 三个捕获位)`。
  4. 成功且 `restoredCount` 大于 0：在本机记录（`client/task-ledger.ts`）里登记一条仅在此设备的分支。名称是「恢复到」加目标行在时间线上的标题（`versionLabel()` 的结果，例如「恢复到 合并：调价」，不出现服务端写的「Merge 」前缀），重名时在末尾加序号，来源记为系统起名（ADMIN-US-249 的规则：把这些修改全部放弃后，位置回到「主干」，这条分支不再列出）。清撤销栈、重算 ↑N、通知其他标签页、退出独占段，给出结果提示。
  5. `restoredCount` 为 0 或被平台拒绝：切回原分支，用 ADMIN-US-249 交付的删除出口（`versionManager.removeBranch()`）删掉刚建的分支，退出独占段，按成因提示。原分支在整个过程里没有被写入。
  6. 被打断（AC#10）：第 2 步之前先在本机记录里写一条「恢复进行中」，记原分支与新分支的标识，第 4 步登记完成时清除。进入工作台时发现这条记录，就在独占段里切回原分支、删掉新分支（不存在则跳过）、清掉记录，再照常进入；与 ADMIN-US-250 独占段被打断后的处理同一处。
- **被拒成因到文案**。平台的五种成因都是返回值（`packages/rxdb-plugin-working-tree/src/working-tree/restore-command.ts`），`controller.ts` 的 `restoreRejections` 已有对应文案，改成新词汇：`unreachable_target`（目标不在本机主干的历史里，即尚未拉取）提示先拉取；`side_branch_target`（只在被合并的侧枝上）与界面上「分支上的版本」是同一件事，界面先停用，绕过界面直接调用内核时由平台的返回值拒绝；压缩合并（ADMIN-US-275）之后分支上的版本不在主干的任何祖先链上，平台对它们返回的会是 `unreachable_target`（按两种成因的定义推断，交付时用平台用例核对），所以内核按目标所在的列表先判定，分支上的版本一律按「分支上的版本」拒绝，不提示先拉取；`incompatible_schema`（从目标回到本机主干头之间有版本改到了本应用解析不到的实体）写明这个版本含有本应用不认识的数据，出路是改选其他版本或应用更新后再试；`conflict` 提示重试；`dirty_working_tree` 在新建的分支上不会出现，出现即按内部错误上报。
- **确认框里的数字**。「会撤销其后 N 个版本」取时间线上目标行之上、已拉取的行数（目标行是逐页加载出来的，它之上的行都在列表里）。此设备主干落后云端时另写一行落后的版本数与先拉取的入口；仍可继续，恢复以此设备的主干为准，推送后的差异由合并预览裁决（C04）。
- **恢复总是落在一条有名字的新分支上**，三档主干保护下都一样：恢复结果推送到这条分支后，按主干保护送审、请求合并或一键「合并到主干」进入主干（C12），没有在主干位置推送即进入主干的路径。平台把恢复记成一次未结束的恢复会话（`status().restoring`），推送时的存版本（`commit()`）或放弃修改（`discard()`）都会结束它。恢复之后继续编辑不受影响：再保存会让会话捕获的工作树修订号对不上，`status()` 改报 `conflicted`（`packages/rxdb-plugin-working-tree/src/working-tree/status.ts`），这只是摘要上的一位，不挡存版本，存版本照样结束会话；界面不把它当错误呈现，也不据此停用推送。
- **只读成员与功能权限表**。在 [ADMIN-US-242](ADMIN-US-242-role-based-visibility.md) 的 `space-features.ts` 里登记：历史页的菜单与路由需要 `read`；「恢复到此版本」需要 `edit`（C08；功能权限表不再有「适用空间」一列，C12）；恢复入口无权时隐藏，对应的服务端命令是登记分支与上传版本，负例标题对应 AC#8。入口按这张表显隐，内核在第 1 步再判一次；这两处都是界面层。安全边界在服务端：没有 `edit` 的会话登记分支与上传版本被 `authorize()` 拒绝（`server/access.ts`）。
- **离线**。时间线、版本改动与对比都要读云端；离线时只显示本次会话已读到的内容（`CommitHistory` 与 `client/content-cache.ts` 的内存缓存），其余入口停用并写明原因。恢复是本机动作，离线可用，目标是否在本机由平台 `restore()` 的返回值裁决。
- **规模**。恢复把整库与目标版本的差异写进工作树，万级记录下的耗时没有数据，[ADMIN-US-248](ADMIN-US-248-space-scale-quota-retention.md) 的基准里也没有这一档，由本故事自己测：交付时在 sqlite-wasm 加 IndexedDB 上对 1 万条记录的差异测一次恢复的耗时，结果与复验命令写进验收证据；超过 ADMIN-US-226 V2 给拉取定的同一门槛（p95 3 秒）时，确认框写明差异的条数与可能需要较长时间，遮罩显示进行中。单个版本上限是协作包的两条限制，不是平台限制：`records.ts` 的 `maxChanges`（10000 项）与 `commit.ts` 的 `requestBodyLimit`（单个请求体 4 MiB）；差异超过它们时，推送按 ADMIN-US-229 的超限分批处理，本故事不另设上限。
- **工作树内**（C11）。历史页在工作树标签页里同样可读，浏览与对比照常；「尚未拉取」按 ADMIN-US-230 记在本机记录里的本机主干头判定。恢复要切到主干镜像并新建分支，工作树里不能切换与新建分支，恢复入口停用但可聚焦，原因与 [ADMIN-US-260](../../archive/collaboration/ADMIN-US-260-worktree-parallel-editing-management.md) 动作表里「恢复到此版本」一行一致（回主工作树操作），并带「在主工作树打开此页面」。ADMIN-US-260 已撤回（D-38），Admin 不开工作树，本条不再适用，不补这一处与对应用例。
- **现有证据**。「在主干版本处建分支再 `restore()` 到更早的版本」已有浏览器级证据（`e2e/collaboration.spec.ts` 的「恢复历史版本」用例，sqlite-wasm 加 IndexedDB），本故事不新增需在 ADMIN-US-226 验证的假设；该用例随本故事改到新入口与新落点，登记进 ADMIN-US-228 的迁移清单。
- **三端对称**。历史页、对比面板与恢复确认框是协作包里的一份原生 DOM，数据与命令经 ADMIN-US-227 的内核，三端沿用 ADMIN-US-237 的分区宿主，不各写一份。testid：页面 `history-page`（D-32 起是「我的修改」页历史页签的左栏），位置选择器 `history-position`（随 D-32 取消，见 ADMIN-US-276），行 `history-row`（带 `data-version-id`、`data-pulled`、`data-kind`，取值 `merge`、`branch`），动作 `history-compare`、`history-restore`，对比结果 `history-compare-result`，确认框 `history-restore-confirm`；「我的修改」页历史页签的内容 `my-changes-history`（页签本身由 ADMIN-US-231 登记），待拉取一组沿用 ADMIN-US-231 的 `my-changes-incoming`，本故事加上本分支与主干两组 `my-changes-history-group`（带 `data-group`：`branch`、`main`），行沿用 `history-row`，跳转 `my-changes-history-open`（随 D-32 取消）；登记进 ADMIN-US-227 的契约。停用的入口用 `aria-disabled` 加原因。文案进 `messages.ts` 的词条目录。

## 实现文件

- `rxdb-admin-template/packages/collaboration/src/client/history-view.ts` —— 主干时间线的行内容、位置选择器、两版本勾选、恢复确认框与停用原因；审计时间线一段不动
- `rxdb-admin-template/packages/collaboration/src/client/commit-history.ts` —— `HistoryBranch` 增加按分支标识的一种
- `rxdb-admin-template/packages/collaboration/src/client/version-compare.ts`（新增）—— 对比结果面板的原生 DOM
- `rxdb-admin-template/packages/collaboration/src/client/controller.ts` —— `restoreVersion()` 改为纯本机恢复；`historyRange()` 支持任意已推送的分支；`restoreRejections` 换成新词汇
- `rxdb-admin-template/packages/collaboration/src/client/team-tasks.ts` —— 新增「在本机主干头建分支并恢复」及失败回退；现有 `restore()` 复用
- `rxdb-admin-template/packages/collaboration/src/client/task-ledger.ts` —— 登记恢复产生的仅在此设备的分支
- `rxdb-admin-template/packages/collaboration/src/derive.ts` —— 两个版本之间的净差异
- `rxdb-admin-template/packages/collaboration/src/reader.ts` —— 版本的来源分支与变更请求、各版本的记录数、两版本对比的读取
- `rxdb-admin-template/packages/collaboration/src/client/diff-table.ts` —— 表头用「较早 / 较晚」
- ADMIN-US-231 新增的「我的修改」页（文件名以 231 为准）—— 「历史」页签：待拉取、本分支与主干三组，行渲染复用历史页，「在历史页查看」
- `rxdb-admin-template/packages/collaboration/src/space-features.ts`（ADMIN-US-242 新增）—— 登记历史页与恢复入口
- `rxdb-admin-template/supabase/migrations/`（新增一份迁移）—— 按版本返回改动记录数的只读读取函数及授权
- `rxdb-admin-template/deploy/migrations.json` —— 登记新迁移的回滚说明
- `rxdb-admin-template/packages/collaboration/src/messages.ts` —— 行内容、对比、确认框、结果提示与停用原因的词条
- `rxdb-admin-template/packages/collaboration/src/client/history-view.spec.ts` —— 行内容、未拉取标记、分支位置、恢复入口的显隐与停用原因
- `rxdb-admin-template/packages/collaboration/src/client/commit-history.spec.ts` —— 按分支标识的缓存键
- `rxdb-admin-template/packages/collaboration/src/client/team-tasks.spec.ts` —— 恢复的各步、无差异与被拒时不留下新分支、被打断后的清理、恢复分支重名时加序号
- `rxdb-admin-template/packages/collaboration/src/reader.spec.ts` —— 两版本净差异（改了又改回、新增后删除）、来源分支的补读
- `rxdb-admin-template/packages/collaboration/src/server/read-projections.integration.spec.ts` —— 记录数读取函数的可见性：成员、只读成员、被移出成员、跨工作区
- `rxdb-admin-template/packages/collaboration/e2e/collaboration.spec.ts` —— 「恢复历史版本」用例改到新入口与新落点
- `rxdb-admin-template/packages/collaboration/e2e/shell/version-history.spec.ts`（新增）—— 三端同一份浏览器用例（含「我的修改」页的历史页签）；目录由 ADMIN-US-225 建立

## References

- [同步、空间与分支体验重做：方案与实施计划](../../plans/sync-workbench-redesign-tasks.md)
- [协作共享契约](../../collaboration-contract.md#下一版规则)：C09 的可见性与保留、C08 的功能权限表、C07 的用户词汇（合并人与作者）、C06、C11 的工作树内动作
- [决策 D-14～D-24](../../decisions.md#d-14单一数据通道)：D-16；[D-25](../../decisions.md#d-25废除空间统一进共享工作台取消直接推送以压缩合并进入主干)、[D-26](../../decisions.md#d-26外壳减负顶栏只留全局入口分支进底部状态栏推送与拉取合成一个按钮修改独立成页)；[统一工作台改动清单](../../plans/unified-workbench-tasks.md)
- [ADMIN-EPIC-008](../../epics/ADMIN-EPIC-008.md)
- 前置：[ADMIN-US-213 提交历史、合并审计与版本恢复草稿](ADMIN-US-213-history-audit-restore.md)
- 前置：[ADMIN-US-249 工作分支：保存即有分支与顶栏分支芯片](ADMIN-US-249-working-branch-and-branch-chip.md)（建工作分支的三步、删除出口、系统起名的规则）
- 前置：[ADMIN-US-230 顶栏显式拉取：主干落地并立即可见](ADMIN-US-230-explicit-pull-visible.md)（本机主干头、版本说明的格式化函数 `versionLabel()`、历史页签读的待拉取读取函数）
- 前置：[ADMIN-US-250 本机一致性保护：多标签页、切换与拉取期间不写错分支、撤销边界](ADMIN-US-250-local-consistency-multi-tab-undo-boundary.md)（独占段与跟随）
- 前置：[ADMIN-US-242 按角色显隐：菜单、路由、顶栏与页面入口同一口径](ADMIN-US-242-role-based-visibility.md)（`space-features.ts`：历史页与恢复入口的登记）
- 前置：[ADMIN-US-231「我的修改」页](ADMIN-US-231-sync-center.md)（恢复后的修改清单；页面框架与页签，本故事交付其中的历史页签）
- 前置：[ADMIN-US-235 合并之后的本机落地](ADMIN-US-235-after-merge-local-landing.md)（合并后的结果提示经同一个 `versionLabel()`）
- 前置：[ADMIN-US-227 同步工作台内核、三端同名绑定与顶栏同步组](ADMIN-US-227-sync-workbench-kernel-bindings-header.md)
- 前置：[ADMIN-US-237 进入共享工作台、路由与上下文恢复](ADMIN-US-237-space-switcher-routes-restore.md)（历史页的地址 `/history`）
- 相关：[ADMIN-US-260 工作树：为另一条分支开独立编辑位并集中管理](../../archive/collaboration/ADMIN-US-260-worktree-parallel-editing-management.md)（工作树内恢复入口停用）
- 相关：[ADMIN-US-253 分支管理：列表、改名、归档、恢复与删除](ADMIN-US-253-branch-management.md)、[ADMIN-US-254 团队分支：看见同事在改什么，并能移交](ADMIN-US-254-team-branches-transfer.md)（分支列表与净改动）、[ADMIN-US-255 看得懂的差异与冲突处理](ADMIN-US-255-readable-diff-conflict-resolution.md)（差异的呈现）、[ADMIN-US-259 审计日志](ADMIN-US-259-space-audit-log.md)、[ADMIN-US-262 一步送审与请求合并](ADMIN-US-262-one-step-submit-request-merge.md)（无需审核时的一键「合并到主干」）、[ADMIN-US-275 压缩合并](ADMIN-US-275-squash-merge-single-parent-main.md)（主干版本只有单父，升级前的合并版本保持原样）
- 旧故事：[ADMIN-US-221 团队任务草稿落在 RxDB 工作树](ADMIN-US-221-task-drafts-on-working-tree.md)（AC#5 恢复落在工作树，保留）、[ADMIN-US-218 差量提交与有界命令成本](ADMIN-US-218-delta-commits-bounded-cost.md)
- 平台能力：[US-306 工作树与提交操作](../../../../requirements/stories/collaboration/US-306-working-tree-commits.md)（`status()`）
- 平台能力：[US-308 分支隔离与跨 realm 冲突检测](../../../../requirements/stories/collaboration/US-308-branch-isolation-conflict.md)（`switchBranch()`、`removeBranch()`、`resetSessionState()`）
- 平台能力：[US-307 历史恢复会话](../../../../requirements/stories/collaboration/US-307-restore-session.md)
- 平台能力：[US-320 放弃与恢复回写业务表](../../../../requirements/stories/collaboration/US-320-discard-restore-projection.md)
- 平台能力：[US-314 可写检出位与从提交建分支：对齐 GitHub Desktop 3.6 的 worktree](../../../../requirements/stories/collaboration/US-314-writable-worktrees.md)（只用其中的 `createBranchFromCommit()`）
