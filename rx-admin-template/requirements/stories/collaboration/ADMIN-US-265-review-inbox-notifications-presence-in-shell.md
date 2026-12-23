---
id: ADMIN-US-265
title: 变更请求收件箱、通知与在线成员进入外壳
status: Done
priority: Medium
epic: ADMIN-EPIC-009
created: 2026-11-29
updated: 2026-12-19
tags: [admin, notification, presence, shell, collaboration]
dependsOn:
  [
    ADMIN-US-214,
    ADMIN-US-215,
    ADMIN-US-231,
    ADMIN-US-233,
    ADMIN-US-235,
    ADMIN-US-237,
    ADMIN-US-254,
    ADMIN-US-262,
    ADMIN-US-263,
    ADMIN-US-243,
    ADMIN-US-245,
    ADMIN-US-248
  ]
capabilities: []
---

# 用户故事：变更请求收件箱、通知与在线成员进入外壳

## 作为/我想要/以便

**作为** 工作台成员，尤其是审核者与有合并权的成员
**我想要** 在任何页面的顶栏铃铛就看到别人做了哪些与我有关的事、有几条变更请求在等我审核，在变更请求页看到谁在线、在看什么
**以便** 不用专门进一个页面刷新，才知道有没有事要处理

## 背景

- **ADMIN-US-267 改写（本机库下线）**：[ADMIN-US-267](ADMIN-US-267-migrate-local-data-into-personal-space.md) 删去本机工作台库与 `/local/…` 子树，旧地址落到工作台的同名页面。AC#4 的前置改为停在工作台的概览页，删去「本机库页面上没有铃铛」一句；AC#8 删去本机库标签页与切到本机库页面再回来的一步，改为两个工作台标签页与刷新后不重复计数。其余断言不变。
- **D-28 候选（2026-12-03）**：[D-28](../../decisions.md#d-28线上同步与实体页减负) 撤下实体页上方的旧「工作台」面板之后，在线人数「N 人在线」放进 Header 是本故事的候选。评估复用 `chrome.ts` 里按成员去重的 Presence 视图，在 Header 放一个紧凑的人数入口；若纳入，验证同一成员开多页只计一次、离开或失去权限后人数更新、键盘与窄屏可访问，顶栏位置按 D-26 的布局要求评估。变更请求页眉继续承载当前查看位置；在纳入之前，在线成员在变更请求等分区的页头里（实体页上方没有页头）。
- **D-25、D-26 改写（2026-12-01）**：通知铃铛进顶栏，是顶栏只留的全局入口之一（[D-26](../../decisions.md#d-26外壳减负顶栏只留全局入口分支进底部状态栏推送与拉取合成一个按钮修改独立成页) 第 1 项）；在线成员留在变更请求页的页眉，不进顶栏，也不随窄屏挪进别处（D-26 修订了本故事里在线成员进顶栏的部分）。没有空间与切换器（[D-25](../../decisions.md#d-25废除空间统一进共享工作台取消直接推送以压缩合并进入主干)）：切换器上的待我审核数、按空间读取的计数函数、个人空间不渲染铃铛、切换空间时的隔离都随之取消；直接推送取消，没有隐式变更请求，无需审核档一键「合并到主干」产生的变更请求照常列出（D-24 的修订）；主干保护的档名改为无需审核、需要审核、多级审批。AC#1～AC#10 按此原位改写：AC#4 改为没有切换器的反向断言，AC#5 改为变更请求页页眉的在线成员，AC#8 的跨空间隔离改为工作台与本机库页面之间；规则见 [C12](../../collaboration-contract.md#c12统一工作台主干写入与压缩合并)，处置见[改动清单](../../plans/unified-workbench-tasks.md)。
- 交付阶段：阶段 6，顺序与出口见[计划](../../plans/sync-workbench-redesign-tasks.md#分阶段交付)；归属 [ADMIN-EPIC-009](../../epics/ADMIN-EPIC-009.md)。阶段 6 的出口里在线成员一项改为留在变更请求页页眉（D-26），通知铃铛进顶栏。阶段 6 内排在 [ADMIN-US-262](ADMIN-US-262-one-step-submit-request-merge.md)、[ADMIN-US-263](ADMIN-US-263-single-screen-review-merge-checklist.md) 之后：铃铛呈现的审核类通知由这两条故事写入，AC#1、AC#3 要断言它们写下的类别。
- 承接的旧验收：ADMIN-US-214 AC#1（入口位置与各类通知的呈现；新类别的写入由 ADMIN-US-262、ADMIN-US-263 交付）；ADMIN-US-215 AC#1（入口位置：D-26 之后仍是变更请求页页眉，本故事补上人数与头像、扩大上报范围）。通知只在工作台内可见、能跳到正确的变更请求与字段，在线成员只对工作台成员可见，这两条保证保留；214 AC#2～AC#5 与 215 AC#2～AC#6 不变。旧故事保持 Done 留档，本故事交付时在对应旧 AC 旁注明接替关系。
- 现状（通知）：通知是协作页里的一个分区（协作包 `rx-admin-template/packages/collaboration/src/` 下的 `client/notifications-view.ts`，本节其余路径同此前缀；[ADMIN-US-237](ADMIN-US-237-space-switcher-routes-restore.md) 之后是侧栏的「通知」一项），离开这一页就看不到未读数。通知行没有类别（`model.ts` 的 `Notice` 只带变更请求、讨论与合并预览三个标识），界面只有两句话：「讨论里有新的意见或提及了你」与「你订阅的 PR 有新动态」。类别列由 [ADMIN-US-233](ADMIN-US-233-permission-change-feedback.md) 的迁移在阶段 3 加上，此后各故事在同一入口里各加自己的类别。
- 现状（变更请求列表）：`client/pr-view.ts` 的 `list()` 把最近 50 条（`client/controller.ts` 的 `teamWindowSize`）按时间倒序排成一列，没有分组与筛选；哪些在等我审核，要逐条点开看审核记录。
- 现状（在线成员）：在线成员是协作页页头的一个下拉（`client/chrome.ts` 的 `presence()`；ADMIN-US-237 之后暂放在变更请求页页眉），数据来自私有频道的 Realtime Presence（`client/workspace-feed.ts`）。当前位置只在变更请求页重绘时上报（`client/mount.ts` 调 `trackPresence()`），在实体页上的成员只显示「在线」。
- 规则来源：待办入口分工、同一事件只进一个入口（按设备判定）、元数据自动刷新与「待我审核」的口径见[共享契约的下一版规则](../../collaboration-contract.md#下一版规则) C07「需要处理与通知」，工作台与主干保护的三档见 C12。通知类别谁产生谁登记，本故事只做入口、筛选与呈现，不新增类别。顶栏布局见[改动清单](../../plans/unified-workbench-tasks.md)的「信息架构」。

## 范围边界

### In Scope

- 顶栏通知铃铛（工作台的页面上；本机库页面不出现）：未读数、通知面板、「全部」「未读」「待我审核」三个筛选、点条目标为已读并直达目标
- 铃铛按「类别 → 图标、一句话、去向」的登记表呈现各故事写入的通知：ADMIN-US-262 的被请求审核、被请求合并、有新版本；ADMIN-US-263 的被提及、被退回修改、已合并、后续阶段可以审核了、自动合并已失效；ADMIN-US-233、243、245、248、254、272 各自的类别
- 去向只指向收件人点开当下有权打开的页面，没有这样的页面时在面板里展开详情、不跳转；成员离开后的遗留通知保留 ADMIN-US-254 加在行上的「移交」「关闭」动作
- 变更请求页的列表分三组：待我审核、我发起的、全部；无需审核档一键「合并到主干」产生的变更请求照常列在「我发起的」「全部」里
- 「待我审核」的统一口径：一个服务端读取函数，同时供列表分组、铃铛筛选与内核快照里的待我审核数（ADMIN-US-247 的概览读同一个值）使用
- 在线成员留在变更请求页的页眉（D-26）：人数、头像、名单、每人正在查看的变更请求或记录、所在的分支；在工作台的任何页面都上报位置
- 旧入口下线：侧栏「通知」项与通知分区
- 离线、漏收实时通知与多标签页下的一致性

### Out of Scope

- 新的通知类别与它们的写入、收件人：谁产生谁登记。角色变更（ADMIN-US-233）；主干保护变更（[ADMIN-US-243](ADMIN-US-243-space-settings-protection-stages.md)）；成员退出与遗留数量（[ADMIN-US-272](ADMIN-US-272-leave-space-succession.md)）；邀请被拒绝（[ADMIN-US-245](ADMIN-US-245-role-based-invite-landing-card.md)）；用量接近上限（[ADMIN-US-248](ADMIN-US-248-space-scale-quota-retention.md)）；分支移交（[ADMIN-US-254](ADMIN-US-254-team-branches-transfer.md)）；被请求审核、被请求合并、有新版本（ADMIN-US-262）；被提及、被退回修改、已合并、后续阶段可以审核了、自动合并已失效（ADMIN-US-263）
- 「需要处理」条目及通知扣除（[ADMIN-US-232](ADMIN-US-232-needs-attention-divergence-uncertain-session.md)、ADMIN-US-233、[ADMIN-US-235](ADMIN-US-235-after-merge-local-landing.md)、ADMIN-US-254）；铃铛读取扣除之后的列表
- 邮件、短信与移动推送：不在本轮
- 给非成员（含已被移出的成员）的站内通知：不做，失去查看权后读不到工作台的任何通知
- 指派审核人、看板、到期提醒：不在本轮（Epic 的非目标）
- 「全部标为已读」与通知偏好设置：不在本轮
- 本机库页面（`/local/…`）上的铃铛：不出现
- 顶栏在线成员：D-26 改为留在变更请求页页眉，不进顶栏，窄屏时也不挪进「我的修改」页或别处
- 空间切换器上各空间的待我审核数与它的缓存、按全部空间返回条数的读取函数：D-25 取消（没有空间切换器）
- 个人空间（[ADMIN-US-266](../../archive/collaboration/ADMIN-US-266-personal-space.md)）不渲染铃铛与在线成员、跨空间合并的通知列表、切换空间时的隔离：D-25 取消（没有个人空间，只有一个工作台）
- 直接推送产生的隐式变更请求的排除：D-25 取消（没有直接推送，也就没有隐式变更请求）
- 在线位置里的所在分支字段（ADMIN-US-254）；本故事只在页眉补上人数与头像并扩大上报范围
- 变更请求详情页（ADMIN-US-263）；送审与请求合并的动作（ADMIN-US-262）
- 已凑够批准、等待合并的变更请求对有合并权成员的提醒：不在本轮

## 验收标准

| #   | 前置条件                                                                                                                                                                                                                                                                                                                                                      | 操作                                                                                                                                                                                             | 预期结果                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | 状态 |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 我是审核者，在线，停在工作台的实体页；有 3 条未读通知：在某条讨论里被提及、被请求审核、角色变更（由只读成员改为审核者）各 1 条。工作台的管理员丁有 1 条成员离开后的遗留通知：离开者名下 1 条已推送的分支与 1 条进行中的变更请求；工作台里另有编辑者戊                                                                                                         | 查看顶栏铃铛并点开；点「未读」筛选；点那条角色变更通知；再点那条被提及的通知；刷新页面。丁在铃铛里点开那条遗留通知，对那条分支点「移交」并选戊                                                   | 铃铛徽标显示未读 3 条。面板里新的在上，每条写明谁、做了什么与时间，变更请求类的写明是哪条变更请求，未读的有文字标记。「未读」筛选下恰好 3 行，与徽标数相等。点角色变更通知：在面板里展开调整人、原角色与新角色，地址不变，不出现无权访问页，这条标为已读、徽标变为 2。点被提及的通知：标为已读、徽标变为 1，页面到达那条变更请求并定位到那条讨论及它所指的记录与字段；刷新后仍定位在同一处。丁点开后在面板里展开离开者名下的 1 条分支与 1 条变更请求，各带「移交」「关闭」；移交完成后这条分支出现在戊的「我的分支」，详情里这一行标为已处理。只用键盘可以展开面板、移动、打开与收起。侧栏不再有「通知」项，旧的通知地址转到变更请求页 | ✅   |
| 2   | 主干保护为需要审核，我是合并者。工作台里有：2 条等我批准；1 条我已批准、之后合并预览没有变化；1 条我退回修改后作者又推送了新版本；2 条有冲突、当前合并预览由我处理冲突后生成，其中一条我手动填写了一处取值，另一条只选了「用分支的」；1 条我自己发起的；1 条已合并；另有 2 条是改为需要审核之前、在无需审核档由另一名合并者一键「合并到主干」产生的（已合并） | 打开「变更请求」，依次查看三个分组；再点铃铛的「待我审核」筛选                                                                                                                                   | 「待我审核」恰好 4 条：等我批准的 2 条、退回后有新版本的那条与只选了「用分支的」那条，分组上的数字是 4；我已批准的那条与我手动填写过取值的那条不在其中。「我发起的」1 条。「全部」按时间倒序恰好列出这 10 条，一键合并产生的 2 条照常列出、标为已合并，不在「待我审核」里。铃铛「待我审核」列出的是同样 4 条，点任一条到达该变更请求                                                                                                                                                                                                                                                                                                   | ✅   |
| 3   | 主干保护为需要审核：编辑者甲、审核者乙、合并者丙都在线，乙停在实体页，甲此设备在该分支上没有未推送修改。另一次主干保护为无需审核（用例按 ADMIN-US-225 的基座切换档位，不靠第二个空间）：编辑者甲、合并者丙与另一名编辑者在线                                                                                                                                  | 需要审核时依次：甲送审；乙在讨论里提及丙；乙退回修改；甲再推送一个新版本；乙批准，丙合并。无需审核时：甲请求合并                                                                                 | 每一步之后，对应的人不刷新即在铃铛看到一条新通知，未读数加一，文案与去向按类别区分：送审后乙与丙各收到被请求审核；被提及后丙收到被提及；退回后甲收到被退回修改；新版本后乙收到有新版本，没有给过结论的丙收不到；合并后甲收到已合并，写明合并人。每条点开都到达这条变更请求。请求合并后丙收到被请求合并，另一名编辑者收不到。每一步的操作者自己不收到这一步的通知；通知里没有任何记录内容                                                                                                                                                                                                                                               | ✅   |
| 4   | 我在工作台有 2 条待我审核；当前停在工作台的概览页（本机库页面 `/local/…` 随 ADMIN-US-267 下线，旧地址落到工作台的同名页面）                                                                                                                                                                                                                                   | 查看顶栏与账号菜单；另一名成员此时再送审一条、请求我审核；打开旧地址 `/s/<原空间标识>/pulls`；断网后打开铃铛的「待我审核」筛选                                                                   | 顶栏与账号菜单里没有空间切换器，也没有按空间显示的待我审核数（D-25）；另一名成员送审之后不刷新，铃铛的「待我审核」筛选由 2 条变为 3 条。旧地址转到 `/pulls`（D-33），「待我审核」分组恰好 3 条。断网后筛选显示上次读到的 3 条并标注读取时间                                                                                                                                                                                                                                                                                                                                                                                            | ✅   |
| 5   | 甲、乙、丙与我同时在工作台：甲停在实体页、在一条已推送的分支上；乙在看一条变更请求；丙刚进入、在主干位置；我停在变更请求页。视口宽 1280 像素，之后缩到 760 像素                                                                                                                                                                                               | 查看变更请求页页眉的在线成员并展开；甲关闭页面；缩窄视口后再看顶栏与页眉                                                                                                                         | 变更请求页页眉显示在线人数与头像。展开后每人一行，位置按 ADMIN-US-254 的显示规则取一条，改由内核按路由上报后结果不变：乙是那条变更请求的标题，甲停在实体页也显示所在分支的名称，丙显示在线；我自己有文字标记。甲关闭页面后从名单消失，人数减一。两种宽度下顶栏都没有在线成员（D-26），铃铛都在顶栏；760 像素时页眉的在线成员仍可展开出同一份名单                                                                                                                                                                                                                                                                                       | ✅   |
| 6   | 一名非成员、一名只读成员、一名审核者各有一个有效会话；审核者有 1 条未读通知                                                                                                                                                                                                                                                                                   | 非成员直接读取工作台的通知投影与待我审核读取函数，并尝试加入工作台的实时频道；只读成员调用待我审核读取函数，再用审核者那条通知的标识直接调用标为已读；审核者被移出工作台后打开那条通知原来的地址 | 非成员读不到任何通知行，读取函数不返回任何变更请求，频道加入被拒。只读成员的待我审核为空。标为已读被服务端拒绝，审核者的未读数不变。被移出后打开地址得到无权访问页，页面与标题不出现工作台名、变更请求标题与讨论内容                                                                                                                                                                                                                                                                                                                                                                                                                   | ✅   |
| 7   | 我在线打开过铃铛。三种情形：断网；实时连接中断而页面仍在线，期间有 2 条给我的新通知；离线冷启动进入此设备载入过的工作台                                                                                                                                                                                                                                       | 断网时查看铃铛与变更请求页页眉的在线成员，并点一条未读通知；实时连接恢复或页面回到前台；冷启动后查看铃铛                                                                                         | 断网：铃铛显示断网前读到的列表，写明离线与读取时间；点通知可以打开目标页，但不标为已读、不排队；在线成员写明离线时无法显示，不显示成 0 人在线。恢复后不需任何点击，未读数与列表补齐那 2 条，徽标数等于「未读」筛选的行数。冷启动：铃铛不显示数字，面板写明联网后显示通知                                                                                                                                                                                                                                                                                                                                                               | ✅   |
| 8   | 同一账号开着两个标签页，都在工作台的页面上；工作台有 2 条未读通知。另一情形：我的变更请求被合并时，这台设备在该分支上还有未推送修改                                                                                                                                                                                                                           | 在一个标签页点开一条通知；之后刷新另一个标签页。另一情形下先不刷新查看铃铛与「我的修改」页，再点拉取后查看一次，最后关闭「需要处理」里的条目                                                     | 另一个标签页不刷新，未读数同步减一；刷新之后未读数仍为 1，没有重复计数。另一情形：拉取前后这次合并都只出现在「需要处理」里，铃铛的未读数与列表不含它；条目关闭后它也不再算作未读                                                                                                                                                                                                                                                                                                                                                                                                                                                       | ✅   |
| 9   | 三端（Angular / React / Vue）；ADMIN-US-225 预置的角色账号                                                                                                                                                                                                                                                                                                    | 运行同一份铃铛、列表分组与在线成员用例，界面语言中文与英文各一遍                                                                                                                                 | 结果、文案与 testid 一致；新通知到达时读屏以不打断的方式读出未读数的变化；没有未翻译的文字；任一端缺入口即失败                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | ✅   |
| 10  | 管理员丁与编辑者戊都在线；另一名管理员把主干保护由无需审核改为需要审核；丁发出的一份邀请被受邀人拒绝；工作台用量越过配额的 80%                                                                                                                                                                                                                                | 丁与戊各自打开铃铛，依次点开收到的每条通知                                                                                                                                                       | 丁收到主干保护变更、邀请被拒绝、用量接近上限各一条（ADMIN-US-243、245、248 写入），各按登记表显示图标与一句话；点开分别进入「主干保护」页（`/protection`）、「邀请记录」页（`/invitations`）与用量与配额所在的页面（ADMIN-US-248 定），各自标为已读。戊只收到主干保护变更一条（另两类只发给持有 manage 的成员）：点开在面板里展开调整人、原档与新档，地址不变，不出现无权访问页，这条标为已读                                                                                                                                                                                                                                          | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据（进行中：按 D-30 本轮浏览器层只在 React 上验收。`e2e/shell/notification-bell.spec.ts` 的三条用例在 CI「Admin React e2e」运行 47675728215 上、`e2e/shell/review-inbox.spec.ts` 的用例在运行 47677512428 与 47678664437 上 `react`、`react-en` 两个项目通过。AC#1 的遗留通知行内「移交」「关闭」随 ADMIN-US-254 AC#16 交付，在运行 47692858976 上通过；全部 AC 通过）：

- 实现：顶栏铃铛 `client/notification-bell.ts`（`mountNotifications()`，经 `client/sync-slot.ts` 的 `mountNotificationsSlot()` 懒挂，三端复用同步槽位的薄宿主 `part="bell"`，挂在 `headerEnd` 同步组之后、账号菜单之前，本机数据页面不挂）；行渲染沿用 `client/notifications-view.ts` 的 `noticeRow()`，整页视图删除；去向按 `noticeDestination()` 的类别登记表与功能权限表判定，无权跳转时展开 `notification-detail`；变更请求类去 `/changes/:id?thread=<讨论>`，`client/mount.ts` 按地址定位讨论，刷新后仍定位。在线成员 `client/presence-menu.ts`（人数、至多 5 个头像与「+N」、我排第一其余按名称、位置按「变更请求、记录、所在分支、在线」取一条，频道不在已订阅时写明离线时无法显示）。待我审核：迁移 `supabase/migrations/202612080265_review_inbox.sql` 的读取函数 `admin_review_inbox()` 与 `prs_status` 索引（`deploy/migrations.json` 登记回滚说明），`reader.ts` 的 `reviewInbox()`，控制器随每份新的团队页重读（`CollaborationController.reviewInbox`），变更请求页列表分三组（`change-request-group`），铃铛的「待我审核」筛选与概览的待我审核数读同一份。侧栏「通知」项下线，`retiredSpaceRoutes` 让三端路由把 `/notifications` 转到 `/changes`。「我发起的」「全部」经团队页窗口同一个读取函数 `admin_pr_page()`（迁移 `supabase/migrations/202612090248_team_page_windows.sql`，多带可选的作者参数 `p_author_id`，按写入顺序倒序分页、行是紧凑写法，作者一支走索引 `prs_author`）读取：`reader.ts` 的 `prPage()`，控制器 `changeRequestList()` / `loadEarlierChangeRequests()`，修订号前进后按已读页数重读，离线保留上次结果，不经团队页窗口；点开窗口之外的先按标识读进团队页。在线成员在外壳移动端判定下页眉只写人数（`data-compact`）；查看位置改为按路由上报（变更请求取路由参数、记录取选中记录，只在路由、选中记录或上下文变化时上报，`client/mount.ts` 的 `reportViewing()`），不再随每次重绘调用，所在分支由控制器在状态变化时补上。
- AC#1 ✅：单测 `client/notification-bell.spec.ts`（徽标与「未读」筛选行数一致、新的在上、角色变更展开详情不跳转、被提及带讨论标识跳转、Esc 收起焦点回铃铛）、`client/mount.spec.ts`（按 `?thread=` 定位、刷新后仍定位）；浏览器用例「铃铛：徽标是未读数……」在运行 47669018494 上通过（键盘展开、未读 4 条、角色变更详情、被提及到达讨论并在刷新后仍在、侧栏没有「通知」、旧地址转到变更请求页）。成员离开后的遗留通知（随 ADMIN-US-254 AC#16 交付）：管理员在铃铛里点开后展开离开者名下的分支与变更请求，分支带「移交」（同一个移交对话框）、变更请求带「关闭变更请求」；移交被接收、团队页里所有者已换人的那条与关闭后重读不再遗留的那条标「已处理」（`data-handled`，没有动作），已发起待接收的写明待谁接收（`notifications-view.ts` 的 `withHandled()`，单测 `notifications-view.spec.ts`）。浏览器用例 `e2e/shell/team-branches.spec.ts`「成员被移出后的遗留」与 `e2e/shell/leave-leftover.spec.ts`「成员自己退出之后的遗留」（在铃铛的遗留里移交给编辑者、编辑者接收后进他的「我的分支」，那一行标已处理；关闭变更请求后那一行标已处理）在 CI「Admin React e2e」运行 47692858976 的 `react`、`react-en` 两个项目通过（按 D-30 只在 React 上验收）。
- AC#2：读取函数与 `approval.ts` 的对照矩阵在真实 PostgreSQL 上通过（`server/read-projections.integration.spec.ts` 的「ADMIN-US-265 待我审核的读取函数」），分页读取函数的逐页读完、不漏不重、只读成员可读与非成员、匿名、越界的负例在同一文件；列表分组单测在 `client/pr-view.spec.ts`、分页在 `client/controller.spec.ts` 与 `reader.spec.ts`。浏览器用例「待我审核的完整夹具」（`e2e/shell/review-inbox.spec.ts`，运行 47677512428）按 AC 的夹具断言：待我审核恰好 4 条（等我批准的 2 条、退回后有新版本的、只选了「用分支的」的冲突），我已批准的与我手动填写过取值的不在其中，「我发起的」1 条，「全部」按时间倒序恰好 10 条、一键合并产生的 2 条标为已合并，铃铛「待我审核」是同样 4 条且点开到达它。
- AC#3：浏览器用例「每一步的通知」（`e2e/shell/review-inbox.spec.ts`，运行 47678664437）：送审后乙与丙各多一条被请求审核、被提及后丙多一条被提及、退回后甲多一条被退回修改、新版本后乙多一条有新版本而没给过结论的丙没有、合并后甲多一条已合并并写明合并人，各自未读数加一、操作者不变，点开都到达这条变更请求（被提及的带讨论）；无需审核时请求合并只有丙收到、另一名编辑者与审核者没有；甲的通知载荷里没有记录内容。其余用例经铃铛打开通知（`openNotifications()`）照常。
- AC#4（随 ADMIN-US-267 改写）：本机数据页面不挂铃铛（`client/sync-slot.spec.ts`）。浏览器用例「工作台里另一名成员再送审一条」（`e2e/shell/review-inbox.spec.ts`，运行 47677512428）：停在概览页、顶栏与账号菜单里没有空间切换器与按空间的计数，另一名成员送审后铃铛「待我审核」不刷新由 2 条变为 3 条，旧地址 `/s/<原空间标识>/changes` 转到 `/changes` 且分组 3 条，断网后筛选显示 3 条并写明读取时间。
- AC#5：单测 `client/presence-menu.spec.ts`（移动端判定只写人数）、`client/chrome.spec.ts`、`client/mount.spec.ts`（按路由上报、重绘不上报）、`client/workspace-feed.spec.ts`、`client/controller.spec.ts`。浏览器用例「在线成员」（`notification-bell.spec.ts`，运行 47675728215：人数、我的标记、实体页上的分支名、切换与改名后跟上、看变更请求的显示标题、关闭页面后消失）与 `e2e/shell/review-inbox.spec.ts` 的「在线成员」（运行 47677512428：主干位置的成员只写在线、1280 与 760 像素时顶栏都没有在线成员而铃铛在顶栏、760 像素时页眉只写人数且展开仍是同一份名单）。
- AC#6：读取函数的非成员、被移出与匿名负例在集成层通过。浏览器用例「只对工作台成员」（`e2e/shell/review-inbox.spec.ts`，运行 47677512428）：非成员读通知投影为空、待我审核读取函数返回空、加入私有频道得到 `CHANNEL_ERROR`；只读成员的待我审核为空，用审核者那条通知的标识标为已读被拒（`not_found`），审核者的未读数不变；审核者被移出后打开那条通知原来的地址得到无权访问页，页面与标题不出现工作台名与变更请求标题。
- AC#7：单测覆盖离线时的列表与读取时间、点开不标为已读、冷启动、在线成员的离线说明。浏览器用例「离线、漏收与冷启动」（`e2e/shell/review-inbox.spec.ts`，运行 47677512428）：实时连接中断（周期核对也钉住）期间的 2 条在恢复后不点击补齐，徽标数等于「未读」筛选的行数；断网时写明离线与读取时间，点一条未读通知打开目标页但不标为已读、联网后也不补发；离线冷启动时铃铛不显示数字、面板写明联网后显示通知。断网时在线成员的说明见 `notification-bell.spec.ts`（运行 47675728215）。
- AC#8（随 ADMIN-US-267 改写）：`shownNotices()` 单测扣除「需要处理」承接的通知。浏览器用例「多标签页」（`e2e/shell/review-inbox.spec.ts`，运行 47677512428）：两个工作台标签页，一个里点开一条通知，另一个不刷新减一、刷新后仍为 1；作者的分支被合并时此设备还有未推送修改，拉取前后这次合并只在「需要处理」里，铃铛的未读数与列表不含它，条目关闭并刷新之后也不算作未读。
- AC#9：按 D-30 只在 React 上验收：两份用例文件都带 `@bilingual`，在上述运行上 `react`、`react-en` 两个项目通过；词条门禁 `messages.spec.ts` 通过；未读数的变化经 `notification-live`（`aria-live="polite"`）读出，在「离线、漏收与冷启动」（运行 47677512428）里断言。
- AC#10：去向对每个类别、五个预设角色的判定在 `client/notification-bell.spec.ts`。浏览器用例「三类管理通知」（`e2e/shell/review-inbox.spec.ts`，运行 47677512428）：另一名管理员改主干保护、丁的邀请被拒绝、用量越过配额的 80%，丁各收到一条、点开分别进入 `/protection`、`/invitations`、`/usage` 并逐条标为已读；编辑者戊只收到主干保护变更，点开在面板里展开调整人、原档与新档，地址不变、不出现无权访问页。

复验命令：协作包单测 `pnpm nx test admin-collaboration --parallel=1`；集成用例在 `rx-admin-template/packages/collaboration` 下 `npx vitest run --config vitest.integration.config.mts src/server/read-projections.integration.spec.ts`；浏览器用例 `gh workflow run admin-react-e2e.yml --ref <分支> -f specs="e2e/shell/notification-bell.spec.ts e2e/shell/review-inbox.spec.ts"`。

## 交付阶段

1. 铃铛进顶栏、变更请求页页眉的在线成员补上人数与头像并按路由上报位置、类别登记表、旧入口下线：不含迁移与新命令。对应 AC#1、AC#3、AC#5、AC#7、AC#10，以及 AC#8 中待我审核以外的部分。
2. 待我审核读取函数、列表分组与铃铛筛选：一条迁移。对应 AC#2、AC#4、AC#6，以及 AC#8 中待我审核的部分。

两步可以分开合入；全部 AC 通过后故事才标 Done。

## 技术笔记

未带前缀的路径相对协作包源码 `rx-admin-template/packages/collaboration/src/`；以 `apps/`、`supabase/`、`deploy/` 开头的相对产品根 `rx-admin-template/`。服务端代码里变更请求仍叫 pr，合并预览叫 candidate，分支叫 task。

**铃铛**

- 新增 `mountNotifications(host, options)`（`client/notification-bell.ts`），约定同 `client/account-menu.ts` 的 `mountAccount()`：`translate`、`subscribeLanguage`、`navigate`，返回卸载函数。三端各一个薄宿主，挂 `headerEnd`，排在 ADMIN-US-227 的同步组之后、账号头像之前，是 D-26 顶栏只留的全局入口之一；只在工作台的页面上渲染，本机库页面不渲染。静态部分只有一个按钮，面板在展开时动态导入，首屏约束同 ADMIN-US-227。
- 数据取 ADMIN-US-227 内核持有的控制器：团队页里本人最近一窗通知（50 条）、未读总数（含窗口之外的）与 `loadEarlierNotices()`。「未读」筛选按未读条件单独读取，不在窗口里筛，否则行数会小于徽标数：`reader.ts` 的 `notices()` 增加按已读状态过滤的读取。
- 行的渲染从 `client/notifications-view.ts` 搬来，改成一张「类别 → 图标、一句话、去向、行内动作」的登记表。ADMIN-US-233、243、245、248、254、262、263、272 在各自交付时已在现有通知入口里按类别给出文案、去向与动作，本故事把它们并入登记表，去向按下一条的规则复核；之后的新类别只加一行。登记表有完备性测试：`model.ts` 通知类别清单里的每一项都要有对应行。
- 去向的规则：每个类别的去向必须是收件人点开当下有权打开的页面，用 ADMIN-US-242 的功能权限表（`space-features.ts`）按工作台的授权快照判定（C08「授权来源」，C12）；没有这样的页面时，点开只在面板里展开详情、不跳转，展开即标为已读。登记表的单测对每个类别、五个预设角色各断言一次：去向要么是判为可用的页面，要么是展开详情。三个类别按此改写：
  - 角色变更（ADMIN-US-233）：收件人是被调整的成员，通常没有 manage，打开「成员与权限」页只会得到无权访问页（ADMIN-US-242 AC#3）。一律展开详情：调整人、原角色、新角色，不跳转。
  - 主干保护变更（ADMIN-US-243）：收件人是全体有效成员。持有 manage 时去「主干保护」页（`/protection`）；否则展开详情：调整人、原档、新档（档名为无需审核、需要审核、多级审批）。
  - 成员离开后的遗留（ADMIN-US-272 的 `member-left`）：保留 ADMIN-US-254 加在行上的动作。点开在面板里展开离开者名下进行中的分支与变更请求，每行带「移交」（打开 254 的 `branch-transfer-dialog`）与「关闭」（`pr_state`，没有 merge 时停用并写明原因，同 254），另给一个到分支页「团队分支」分区的链接；处置过的行在详情里标为已处理。ADMIN-US-254 AC#16「在通知上移交并关闭」在铃铛里照常成立；254 的「有人要把分支移交给你」一行上的「接收」「拒绝」同样保留（254 AC#4）。
- 变更请求类的去向用地址表达：去变更请求地址（`/changes/:id`，D-33 起是 `/pull/:id`），带讨论标识的查询参数，页面按它滚动并高亮 ADMIN-US-263 一屏布局里的讨论。今天是 `client/mount.ts` 的 `openNotice()` 改内存里的 `prs.focusThread`，刷新即丢。通知针对的合并预览已不是当前那份时，沿用现有的「历史位置」标记。其余类别（邀请被拒绝、用量接近上限、分支移交）沿用产生它的故事给出的去向，按上一条的规则判定，不满足时同样展开详情。
- 已读仍是 `read_notice` 命令。它经广播的 `notices` 类别与收件人到达同一账号的其他标签页与设备（`server/signal.ts` 的 `broadcastOf()`），标签页之间不另行通信。离线时不发命令。
- 与「需要处理」互斥：铃铛的列表与未读数取内核扣除之后的结果。扣除机制由 ADMIN-US-235 落进 ADMIN-US-227 的内核，按设备判定（通知是账号级事实，别的设备照常显示）；235 的已合并口径是「这条变更请求名下、不带讨论标识的未读通知」，ADMIN-US-233 的角色变更与 ADMIN-US-254 的分支移交各加一类。本故事不改扣除口径，只读结果（AC#8）。

**通知类别：本故事不新增**

- 类别列、载荷列与可空的变更请求列由 ADMIN-US-233 的迁移交付，库里不加枚举约束，类别谁产生谁登记（见范围边界的 Out of Scope 第一条）。写入规则由各产生者负责：载荷只有标识、原因码与操作者，不含标题、记录值与评论正文；一律不通知操作者自己（ADMIN-US-254 的成员离开遗留除外）；收件人必须是有效且持有 read 的成员。标题由浏览器用变更请求行拼出。
- AC#3 是铃铛的端到端验收：它依赖 ADMIN-US-262 与 ADMIN-US-263 写入的类别，断言的是这些通知不刷新到达铃铛、按类别区分文案与去向、徽标与「未读」筛选一致。

**待我审核：一个读取函数**

- 团队页只带最近一窗变更请求的行，不带各条的审核记录（打开详情才读）。在浏览器里判定「我是否已对当前内容给过结论」要逐条读详情，所以口径放在服务端的只读函数里：一条迁移，定义者函数，条件含成员关系，只授予登录用户，做法同 `admin_shared_records()`。
  - 返回工作台里待我审核的变更请求标识（建议名 `admin_review_inbox`，入参是工作台，即服务端的工作区），供列表分组、铃铛筛选与内核快照里的数量。
  - 原定的按全部空间返回条数的 `admin_review_inbox_counts`（供切换器）随 D-25 不做。
- 口径（C07「需要处理与通知」）：变更请求在待审核（D-25 取消直接推送，没有隐式变更请求要排除），并且满足其一。其一，主干保护为需要审核或多级审批（有审批阶段）：我持有 review、不是作者、不在 C05 修订第 ① 项的排除名单内、至少在一个阶段合格，且我最近一次结论不再针对当前内容，即没有结论，或批准针对的不是当前合并预览（ADMIN-US-264 交付后按批准基准比），或退回修改针对的不是当前来源版本。其二，主干保护为无需审核（零个审批阶段）：我持有 merge 且不是作者，即没有合并权的成员请求合并、等人合并的那些。
- 排除名单与 ADMIN-US-254 写进 `approval.ts`、ADMIN-US-263 同样使用的判定是同一份口径，四类之并：变更请求作者；来源分支（含它接替的各条原分支）的当前与历任所有者；来源分支上任一版本的作者；在当前合并预览上提交过手动填写取值（`custom`）的成员，只对这份预览。前三类读分支状态行上的两份名单（254）；第四类读当前合并预览记下的提交人与冲突选择（`admin_candidates`），只选了「用主干的」或「用分支的」（`target`、`source`）的成员不在此列，预览一换就重新判定。读取函数是 SQL，不能直接调 `approval.ts`，按同样的四类条件写，靠下一条的矩阵保证两边一致。
- 这是呈现用的读模型，不是授权：能不能批准仍由引擎裁决。两边用一份夹具矩阵对照（`server/read-projections.integration.spec.ts`）：对每个夹具状态，函数返回的集合等于用 `approval.ts` 的审核资格与有效批准规则按上述口径算出的集合；夹具覆盖排除名单的四类，其中第四类分「当前预览上手动填写过取值」「只选了二选一」「手动填写的是已被替换的旧预览」三种。前置阶段尚未完成、合并预览有冲突或待刷新、阶段已满都不影响是否列出，能不能批准仍由引擎在批准时裁决；已凑够批准、等待合并的变更请求因此仍会出现在其他合格审核者的待我审核里。
- 变更请求表加「工作区 + 状态」的索引，规模预算见 ADMIN-US-248。
- 「我发起的」「全部」直接读只读投影 `admin_prs`（按作者过滤、按写入顺序分页），不在团队页窗口的 50 条里做筛选。`client/pr-view.ts` 的 `list()` 改为三组；分组名用「我发起的」，不用「提交」一词（术语表里它已让位给「版本」）。

**待我审核数（切换器计数随 D-25 取消）**

- 没有空间切换器，按空间的计数与它的缓存都不做。工作台的待我审核数经内核状态快照交出，键名进 ADMIN-US-227 的键清单与对称性测试；ADMIN-US-247 的概览读同一个值。重连、回到前台时刷新，另在收到 `prs`、`details`、`members`、`policy` 类的失效广播后刷新（成员与阶段配置的变化会改变审核资格）；离线显示上次读到的结果并标注读取时间。

**在线成员**

- 在线载荷（`userId` 与查看位置、所在分支）由成员自己上报，`sessionsOf()`（`client/workspace-feed.ts`）不与频道会话的认证身份核对，显示出的成员身份可能被冒用（ADMIN-US-219 的已知局限）。在线成员（AC#5）只作协作提示，不据此做任何授权或审计判断；服务端校验 Presence 载荷不在本轮。
- 在线成员留在变更请求页的页眉（D-26），不挂 `headerEnd`。新增 `mountPresence(host, options)`（`client/presence-menu.ts`），由 `client/chrome.ts` 的 `presence()`、`onlineMembers()`、`location()` 搬来，挂在变更请求页页眉，补上人数与头像。沿用 testid `presence` 与每行的 `data-user-id`、`data-branch-id`（ADMIN-US-254）。
- 上报位置的时机从「变更请求页重绘时」改为内核按路由与当前分支上报：正在查看的变更请求取路由参数，正在查看的记录取变更请求页的选中记录，所在分支取内核状态（254 的字段）；显示沿用 ADMIN-US-254 的顺序「变更请求、记录、所在分支、在线」取一条，ADMIN-US-215 AC#1、AC#2 的记录上下文不削弱。`client/workspace-feed.ts` 的 `view()` 已做到与上次相同不重发。工作树标签页上报的所在分支是它所挂的分支。
- 没有折叠级别（D-26）：铃铛在各宽度都在顶栏；在线成员只在变更请求页页眉，外壳移动端判定下只显示人数与「+N」，展开名单照常，不挪进「我的修改」页或别处。
- 实时连接不在已订阅状态时名单不可信（控制器的 `onFeedStatus()` 已有这个状态）：写明离线时无法显示在线成员，不显示 0 人。
- 人多时：页眉至多显示 5 个头像，其余合成「+N」，人数照常写全数；展开的名单列出全部在线成员，我自己排第一，其余按名称排序，超过面板高度时在面板内滚动。按人数截断的规则在 `client/presence-menu.spec.ts` 里断言。

**旧入口下线**

- ADMIN-US-237 的工作台路由清单去掉阶段 1 的过渡段 `notifications`，旧地址在三端路由里重定向到变更请求页（`/changes`，D-33 起是 `/pulls`）；三端侧栏随清单少一项，对称性扫描覆盖。`client/notifications-view.ts` 的整页视图删除，只留行渲染。变更请求页页眉的在线成员保留（D-26），改由 `mountPresence()` 渲染。

**离线与漏收**

- 通知与在线成员是元数据，只在内存里，不落盘：离线冷启动没有可显示的列表（AC#7）。广播不保证送达，漏收靠修订号跳号与重连后的 `catchUp()` 整页重读，是现有机制；内核在页面回到前台时再重读一次（ADMIN-US-227）。

**三端对称与依赖**

- 铃铛、在线成员、列表分组都是协作包里的一份原生 DOM。三端只有一个薄宿主（`shell/` 下的通知铃铛，与 `shell/account-menu.*` 同构）和一条路由重定向，由 ADMIN-US-227 的对称性扫描覆盖；在线成员在变更请求页内渲染，不另有宿主。
- testid（建议）：铃铛 `shell-notifications`（带 `data-unread`），面板 `notification-panel`，行 `notification-row`（带 ADMIN-US-233 起的 `data-notice-kind` 与 `data-unread`），无权跳转时展开的详情 `notification-detail`，遗留通知详情里的动作 `notification-action`（带 `data-action`：`transfer`、`close`），筛选 `notification-filter`，列表分组 `change-request-group`（带 `data-group`）；在线成员沿用 `presence`（在变更请求页页眉）。原定切换器行上的 `data-pending-review` 随 D-25 取消。登记进 ADMIN-US-227 的契约文档。文案进 `messages.ts`，中文与英文各一份。
- 不依赖平台新能力，没有需要在 ADMIN-US-226 验证的假设。

**用例迁移**

- `client/notifications-view.spec.ts` 与 `client/chrome.spec.ts` 的在线成员用例随组件搬迁。`e2e/collaboration.spec.ts` 的「Broadcast 驱动刷新…」断言改到顶栏铃铛；「Presence 显示在线成员与查看位置…」留在变更请求页页眉，补人数与头像；「两个空间之间切换保留本机分支并隔离查询、通知与在线成员」随 D-25 没有第二个空间，去向由 ADMIN-US-237 登记。三条都登记进 ADMIN-US-228 的迁移清单。

## 实现文件

- `rx-admin-template/packages/collaboration/src/client/notification-bell.ts`（新增）—— `mountNotifications()`：铃铛、面板、三个筛选、去向与已读；去向按功能权限表判定，无权时展开详情；遗留通知的行内移交与关闭。铃铛与读屏区域常驻、随内核与控制器的每次发布就地更新，按下与松开之间的发布不吞掉点开铃铛的点击（`client/notification-bell.spec.ts` 的「内核与控制器的发布不重建铃铛……」）；面板仍随每次发布重建
- `rx-admin-template/packages/collaboration/src/client/presence-menu.ts`（新增）—— `mountPresence()`：变更请求页页眉的在线成员（人数、头像与名单）
- `rx-admin-template/packages/collaboration/src/client/presence-menu.spec.ts`（新增）—— 头像至多 5 个与「+N」、名单排序
- `rx-admin-template/packages/collaboration/src/client/notifications-view.ts` —— 整页视图删除；各故事的类别文案、去向与 ADMIN-US-254 的遗留通知行内动作并入按类别登记的行渲染
- `rx-admin-template/packages/collaboration/src/client/chrome.ts` —— `presence()`、`onlineMembers()`、`location()` 移出
- `rx-admin-template/packages/collaboration/src/client/pr-view.ts` —— `list()` 分三组；按地址上的讨论标识定位
- `rx-admin-template/packages/collaboration/src/client/mount.ts` —— `openNotice()` 与页面内的位置上报移除
- `rx-admin-template/packages/collaboration/src/client/controller.ts` —— 未读筛选与待我审核的读取；位置上报交给内核
- ADMIN-US-237 的工作台路由清单 —— 去掉通知一项（切换器上的待我审核数随 D-25 不做）
- `rx-admin-template/packages/collaboration/src/client/sync-workbench.ts`（由 ADMIN-US-227 新增）—— 状态快照增加工作台的待我审核数；按路由与分支上报位置
- `rx-admin-template/packages/collaboration/src/reader.ts` —— 按已读状态读取通知；调用待我审核的读取函数；按作者分页读取变更请求
- `rx-admin-template/packages/collaboration/src/messages.ts` —— 铃铛、筛选、分组与在线成员的中英文词条
- `rx-admin-template/supabase/migrations/`（新增一条迁移）—— 待我审核的读取函数及其授权，变更请求表的状态索引
- `rx-admin-template/deploy/migrations.json` —— 登记新迁移的回滚说明
- `rx-admin-template/apps/react/src/app/shell/`、`rx-admin-template/apps/angular/src/app/shell/`、`rx-admin-template/apps/vue/src/app/shell/` —— 各新增通知铃铛的薄宿主及其单测（新增）
- `rx-admin-template/apps/react/src/app/app.tsx`、`rx-admin-template/apps/angular/src/app/app.ts`、`rx-admin-template/apps/vue/src/app/app-layout.vue` —— 铃铛宿主挂到 `headerEnd`
- `rx-admin-template/apps/react/src/app/router.tsx`、`rx-admin-template/apps/angular/src/app/app.routes.ts`、`rx-admin-template/apps/vue/src/app/router.ts` —— 旧通知地址重定向到变更请求页
- `rx-admin-template/packages/collaboration/src/server/read-projections.integration.spec.ts` —— 先写红测试：待我审核读取函数与引擎裁决的对照矩阵；非成员与只读成员的负例
- `rx-admin-template/packages/collaboration/src/client/notifications-view.spec.ts`、`rx-admin-template/packages/collaboration/src/client/chrome.spec.ts` —— 用例随组件搬迁；类别登记表的完备性测试；每个类别的去向对五个预设角色的判定
- `rx-admin-template/packages/collaboration/e2e/collaboration.spec.ts` —— Broadcast 一条的断言改到顶栏铃铛，Presence 一条改读页眉的人数与头像
- `rx-admin-template/packages/collaboration/e2e/shell/`（由 ADMIN-US-225 新增）—— 三端同一份铃铛、分组与在线成员用例
- `rx-admin-template/packages/collaboration/README.md` —— 铃铛与在线成员的 testid 契约

## References

- [同步、空间与分支体验重做：方案与实施计划](../../plans/sync-workbench-redesign-tasks.md)：待办入口分工、路由的过渡段、阶段 6；[统一工作台与外壳减负：改动清单](../../plans/unified-workbench-tasks.md)：顶栏与路由（与前者冲突处以它为准）
- [协作共享契约](../../collaboration-contract.md)：C05 修订第 ① 项（排除名单）、C07「需要处理与通知」「显式边界」、C08「授权来源」、C12
- [Admin 产品决策](../../decisions.md)：D-15、D-18、D-25、D-26（D-17 由 D-25 取代）
- [ADMIN-EPIC-009](../../epics/ADMIN-EPIC-009.md)
- 前置：[ADMIN-US-237 进入共享工作台、路由与上下文恢复](ADMIN-US-237-space-switcher-routes-restore.md)
- 前置：[ADMIN-US-214 评论通知与增强讨论协作](ADMIN-US-214-comment-notifications.md)
- 前置：[ADMIN-US-215 在线成员与当前查看状态](ADMIN-US-215-presence.md)
- 前置：[ADMIN-US-254 团队分支：看见同事在改什么，并能移交](ADMIN-US-254-team-branches-transfer.md)（在线位置的所在分支、排除名单、分支移交通知与遗留通知的行内移交、关闭动作）
- 前置：[ADMIN-US-231 我的修改](ADMIN-US-231-sync-center.md)（需要处理所在的页面，AC#8 的另一情形在这里核对）
- 前置：[ADMIN-US-233 权限变化的即时反馈](ADMIN-US-233-permission-change-feedback.md)（通知行的类别列与角色变更通知）
- 前置：[ADMIN-US-235 合并之后的本机落地](ADMIN-US-235-after-merge-local-landing.md)（通知扣除机制）
- 前置：[ADMIN-US-262 一步送审与请求合并](ADMIN-US-262-one-step-submit-request-merge.md)（被请求审核、被请求合并与有新版本的写入）
- 前置（阶段 6 内的顺序）：[ADMIN-US-263 审核一屏完成：合并条件清单、批准并合并与自动合并](ADMIN-US-263-single-screen-review-merge-checklist.md)（被提及、被退回修改、已合并、后续阶段可以审核了与自动合并已失效的写入；通知的落点）
- 相关：[ADMIN-US-264 主干无冲突前进时保留已有批准](ADMIN-US-264-keep-approvals-on-clean-advance.md)（待我审核按批准基准判断）
- 相关：[ADMIN-US-227 同步工作台内核、三端同名绑定与顶栏同步组](ADMIN-US-227-sync-workbench-kernel-bindings-header.md)（内核、`headerEnd`、顶栏只留全局入口与 testid 契约）
- 前置（阶段 3、4）：[ADMIN-US-243 主干保护：三档与审批阶段配置](ADMIN-US-243-space-settings-protection-stages.md)、[ADMIN-US-245 邀请：按角色、落地卡片一键加入](ADMIN-US-245-role-based-invite-landing-card.md)（主干保护变更、邀请被拒绝的通知类别）、[ADMIN-US-248 规模、配额与保留](ADMIN-US-248-space-scale-quota-retention.md)（列表读取的规模预算、用量接近上限通知）
- 相关：[ADMIN-US-242 按角色显隐：菜单、路由、顶栏与页面入口同一口径](ADMIN-US-242-role-based-visibility.md)（通知去向按功能权限表判定）、[ADMIN-US-247 工作台的搜索、概览与命令面板](ADMIN-US-247-team-space-search-dashboard.md)（概览读同一个待我审核数）
- 不再相关（D-25 不交付）：[ADMIN-US-261 直接推送到主干](../../archive/collaboration/ADMIN-US-261-direct-push-to-main.md)（没有隐式变更请求）、[ADMIN-US-244 自助创建团队空间与空间生命周期](../../archive/collaboration/ADMIN-US-244-self-serve-team-space-lifecycle.md)、[ADMIN-US-266 个人空间](../../archive/collaboration/ADMIN-US-266-personal-space.md)
- 相关：[ADMIN-US-228 术语一次切换与协作用例迁移](ADMIN-US-228-terminology-switch-e2e-migration.md)、[ADMIN-US-225 三端全栈验收基座、角色预置账号与旧验收证据连续性](ADMIN-US-225-fullstack-acceptance-base-evidence-continuity.md)、[ADMIN-US-232 需要处理：分叉、结果不确定与会话过期](ADMIN-US-232-needs-attention-divergence-uncertain-session.md)
- 旧故事：[ADMIN-US-219 协作读取、实时与身份校验改用 Supabase 原生能力](ADMIN-US-219-supabase-native-read-realtime.md)（广播、Presence 与补齐机制，不变）
