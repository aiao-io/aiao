---
id: ADMIN-US-237
title: 进入共享工作台、路由与上下文恢复
status: Done
priority: High
epic: ADMIN-EPIC-007
created: 2026-11-29
updated: 2026-12-17
tags: [admin, workbench, routing, shell, offline, collaboration]
dependsOn: [ADMIN-US-202, ADMIN-US-222, ADMIN-US-226, ADMIN-US-227]
capabilities: [rx:US-035, rx:US-237]
---

# 用户故事：进入共享工作台、路由与上下文恢复

## 作为/我想要/以便

**作为** 工作台的成员
**我想要** 登录后直接进入团队共用的那一个工作台；刷新、新开标签页或点开同事发来的地址，都回到同一个页面，分支停在此设备上我所在的那一条；本机数据只从账号菜单打开，并且一眼看得出它不是工作台
**以便** 不用先选空间或团队，换一次地址也不用重新打开分支，也不会把只在此设备上的本机数据当成团队数据

## 背景

- **D-29 改写（2026-12-06）**：不改 AC 与状态，只改两处说明。其一，一个部署里多出的工作区不处理：[D-29](../../decisions.md#d-29多标签页写入待确认请求与本机库下线按-git-的做法收口) 第 6 项与 [C13](../../collaboration-contract.md#多出的工作区)「多出的工作区」定案，遗留的多余工作区由部署方自行清理，客户端照旧按标识顺序取第一个、旧地址里的标识照旧忽略，见技术笔记「路由」一节。其二，V3 的结论不再决定是否限制只有一个标签页可编辑：D-29 第 1 项定案多标签页照常并行编辑，技术笔记「需在 ADMIN-US-226 验证」同步改写。
- **D-25、D-26 改写（2026-12-01）**：[D-25](../../decisions.md#d-25废除空间统一进共享工作台取消直接推送以压缩合并进入主干) 废除空间，一个部署只有一个共享工作台。本故事由「空间切换器、空间路由与上下文恢复」改为「进入共享工作台、路由与上下文恢复」：空间切换器、空间列表页与 `/s/:空间` 子树下线，工作台占用站点根下的业务路由，`/s`、`/s/:空间/<段>` 与 `/collaboration` 重定向到同名页面；进入即开库、首次载入、刷新与新标签页回到原页、离线进入保留；本机数据（未同步）移到 `/local/…` 子树，入口在账号菜单，页面顶部常驻横幅；[D-26](../../decisions.md#d-26外壳减负顶栏只留全局入口分支进底部状态栏推送与拉取合成一个按钮修改独立成页) 顶栏只留全局入口，位置标识 `shell-location` 取消；不是成员的账号登录后到「还不是成员」页（说明由 [ADMIN-US-240](ADMIN-US-240-first-use-guidance-empty-states.md) 交付）。规则见 [C12](../../collaboration-contract.md#c12统一工作台主干写入与压缩合并)「一个工作台」，路由照[改动清单](../../plans/unified-workbench-tasks.md)的「信息架构」，按它的实施顺序第 2 步交付。AC#1～AC#11 原位改写，AC#12 新增。
- 交付阶段：阶段 1，顺序与出口见[计划](../../plans/sync-workbench-redesign-tasks.md#分阶段交付)；归属 [ADMIN-EPIC-007](../../epics/ADMIN-EPIC-007.md)。可与 [ADMIN-US-227](ADMIN-US-227-sync-workbench-kernel-bindings-header.md) 先行，[ADMIN-US-238](ADMIN-US-238-team-space-entity-pages.md)、[ADMIN-US-249](ADMIN-US-249-working-branch-and-branch-chip.md) 在它之上。
- 承接的旧验收：ADMIN-US-202 AC#2、AC#3；ADMIN-US-204 AC#5；ADMIN-US-206 AC#7。旧故事保持 Done 留档，本故事交付时在对应旧 AC 旁注明接替关系。部署里只有一个工作台，ADMIN-US-202 AC#3 与 ADMIN-US-206 AC#7 的多团队切换不再存在，上下文隔离由 AC#3 的工作台与本机数据之间的往返承接。
- 现状：本故事按空间方向的三步都已有实现。三端有空间列表页 `/s` 与 `/s/:space` 子树（空间守卫、空间布局换库），路由清单与空间标识的编码在 `client/space-directory.ts`（`spaceRoutes`、`encodeSpaceId()`）；顶栏有位置标识与空间切换器（`client/shell-location.ts`、`client/space-switcher.ts`），空间清单、角色与上次位置缓存在 `localStorage`；不可进入页在 `client/space-unavailable.ts`；离开子树的未保存拦截在 `client/space-leave.ts`；换账号时关掉 `/s/` 开头的页签（`closeSpaceTabs()`）；离线外壳应答 `/s/…` 与本机数据的路由（`client/offline-shell.ts`、[collaboration-sw.js](../../../packages/collaboration/public/collaboration-sw.js)）；`/collaboration` 重定向到最近空间。本机数据仍占用 `/`、`/dashboard`、`/entities/…`、`/search`、`/backup`。
- 现状：持有 `read` 的成员进入空间即开库，此设备首次进入时把主干载入本机（C07 的显式边界把它列为「进」的一种），载入状态与离线解锁按空间记在本机记录里（`client/task-ledger.ts`）。这一段在工作台下不变。
- 规则依据：契约 C12「一个工作台」（路由、授权来源、不是成员时的页面）与 C08「本机库与空间上下文」（「空间」读作工作台，切换一条删去）、「界面层不是安全边界」，C01 的会话矩阵（不变），见[下一版规则](../../collaboration-contract.md#下一版规则)；D-17、D-18 里与空间有关的部分由 D-25 取代。

## 范围边界

### In Scope

- 工作台占用站点根下的业务路由，三端同一份路由清单，段名照改动清单的「信息架构」：`/entities/:namespace/:name`、`/changes` 与 `/changes/:id`（变更请求）、`/branches`、`/history`、`/audit`、`/members`（成员与权限）、`/my-changes`（我的修改）、`/invite`（邀请成员）、`/invitations`（邀请记录）、`/protection`（主干保护）、`/usage`（用量与配额，ADMIN-US-248）。本故事交付时有页面的是协作页现有的分区：变更请求、历史与审计 `/history`、通知 `/notifications`、成员 `/members`；其余段在清单里登记，页面与侧栏入口随各自的故事交付（实体页 [ADMIN-US-238](ADMIN-US-238-team-space-entity-pages.md)、分支 [ADMIN-US-253](ADMIN-US-253-branch-management.md)、审计 [ADMIN-US-259](ADMIN-US-259-space-audit-log.md)、我的修改 [ADMIN-US-231](ADMIN-US-231-sync-center.md)（侧栏入口带未推送条数）、邀请成员与邀请记录 [ADMIN-US-245](ADMIN-US-245-role-based-invite-landing-card.md)、主干保护 [ADMIN-US-243](ADMIN-US-243-space-settings-protection-stages.md)）；`/dashboard`、`/search`、`/backup` 在 [ADMIN-US-247](ADMIN-US-247-team-space-search-dashboard.md)、[ADMIN-US-268](ADMIN-US-268-backup-restore-cloud-reconcile.md) 交付前重定向到 `/local/…` 的同名页面；`/` 在 ADMIN-US-247 交付前落到第一个实体页
- 进入工作台：登录后直接进入，不经过选择空间或团队的页面；持有 `read` 的成员进入即打开工作台的本机库；此设备首次进入时载入主干，之后进入不再自动下载
- 上下文恢复：刷新、新开标签页、打开同事发来的地址，回到同一页面，并重新判定会话；分支是此设备工作台库里当前的分支，不随地址切换（打开同事发来的地址不会切到同事的分支）
- 旧地址重定向：`/s` 与 `/collaboration` 到 `/`，`/s/:空间/<段>` 到工作台的同名段（如 `/s/:空间/changes` 到 `/changes`、`/s/:空间/changes/:id` 到 `/changes/:id`），都保留查询参数与邀请片段；侧栏与账号菜单里没有「团队协作」入口；新生成的邀请链接以站点根为基地址
- 本机数据（未同步）移到 `/local/…`：`/local`（开始页）、`/local/dashboard`、`/local/entities/…`、`/local/search`、`/local/backup`；入口在账号菜单；这些页面顶部常驻横幅，写明是本机数据（未同步）并给出「回到工作台」
- 在工作台与本机数据之间往返：地址、侧栏、数据与实时订阅一起切换；工作台的修改留在工作台的本机库，迟到的回执与通知只归工作台
- 有未保存输入时离开工作台（进入本机数据、浏览器后退离开）被拦下并定位到表单
- 外壳页签：退出账号或换成另一个账号时，工作台页面的页签从页签栏关掉
- 离线外壳的接管范围：工作台路由与 `/local/…`
- 不可进入的说明页：「还不是成员」（不是成员的账号）、无权访问（曾是成员、此设备留有锁定的副本）、离线且此设备没有完成首次载入、需要重新登录验证、载入失败
- 下线：空间切换器、空间列表页 `/s`、顶栏的位置标识 `shell-location`、空间清单与角色的缓存、上次位置
- 开发种子、开发导航与产品 README 改为一个工作台（见交付阶段步骤一）

### Out of Scope

- 工作台的实体页 `/entities/:namespace/:name` 与实体页上方的上下文区（[ADMIN-US-238](ADMIN-US-238-team-space-entity-pages.md)）
- 首次载入的进度数字、断点续传与载入完成后的离线完整性（[ADMIN-US-239](ADMIN-US-239-first-load-offline-import-local.md)）；本故事只有「载入中」与「重试」
- 分支芯片、分支菜单与工作分支的建立（[ADMIN-US-249](ADMIN-US-249-working-branch-and-branch-chip.md)）；本故事只保证回到工作台库里当前的那条分支
- 多个标签页之间的分支跟随、锁与遮罩（[ADMIN-US-250](ADMIN-US-250-local-consistency-multi-tab-undo-boundary.md)）
- 功能权限表与五个角色的菜单、路由显隐，直达无权页面时的「需要某角色」说明页，应用层自定义页面进入工作台的登记口（[ADMIN-US-242](ADMIN-US-242-role-based-visibility.md)）；本故事只保留现有的「成员页只对管理员出现」；账号菜单里的「我的角色」（[ADMIN-US-241](ADMIN-US-241-role-presets-member-management.md)）
- 通知铃铛（[ADMIN-US-265](ADMIN-US-265-review-inbox-notifications-presence-in-shell.md)）；在线成员留在变更请求页的页眉（D-26）
- 底部状态栏与同步按钮（D-26，[ADMIN-US-227](ADMIN-US-227-sync-workbench-kernel-bindings-header.md)、[ADMIN-US-249](ADMIN-US-249-working-branch-and-branch-chip.md)）
- 「还不是成员」页的说明与工作台为空时的引导（[ADMIN-US-240](ADMIN-US-240-first-use-guidance-empty-states.md)）；邀请落地卡片与粘贴框（[ADMIN-US-245](ADMIN-US-245-role-based-invite-landing-card.md)）
- 被移出、降权时的说明，以及无权访问页上此设备保留的未推送项数与出路（[ADMIN-US-233](ADMIN-US-233-permission-change-feedback.md)）
- 分支页、审计页、「我的修改」页、主干保护、邀请成员与邀请记录、概览与搜索、备份页的页面本身与侧栏入口（[ADMIN-US-253](ADMIN-US-253-branch-management.md)、[ADMIN-US-259](ADMIN-US-259-space-audit-log.md)、[ADMIN-US-231](ADMIN-US-231-sync-center.md)、[ADMIN-US-243](ADMIN-US-243-space-settings-protection-stages.md)、[ADMIN-US-245](ADMIN-US-245-role-based-invite-landing-card.md)、[ADMIN-US-247](ADMIN-US-247-team-space-search-dashboard.md)、[ADMIN-US-268](ADMIN-US-268-backup-restore-cloud-reconcile.md)）；它们的段由本故事登记在路由清单里
- 工作树子树及其在多个标签页里的占用说明：[D-38](../../decisions.md#d-38撤回受阻的五条故事并归档) 撤回（[ADMIN-US-260](../../archive/collaboration/ADMIN-US-260-worktree-parallel-editing-management.md) 撤回归档），Admin 不提供工作树
- 数据模式与本应用不一致时的处理（[ADMIN-US-246](ADMIN-US-246-entity-space-declaration-schema-rollout.md)）
- 本机数据子树、账号菜单入口与横幅的下线（[ADMIN-US-267](ADMIN-US-267-migrate-local-data-into-personal-space.md)）
- D-25 取消：空间切换器里的「创建团队空间…」「退出空间」「已归档」分组与改名后的即时刷新，个人空间与切换器里置顶的一行，跨空间搜索（[ADMIN-US-244](../../archive/collaboration/ADMIN-US-244-self-serve-team-space-lifecycle.md)、[ADMIN-US-266](../../archive/collaboration/ADMIN-US-266-personal-space.md)、[ADMIN-US-271](../../archive/collaboration/ADMIN-US-271-space-rename-archive-restore.md) 不交付）；退出工作台（入口在账号菜单，标识 `workbench-leave`）归 [ADMIN-US-272](ADMIN-US-272-leave-space-succession.md)

### 前置的平台能力

- 顶栏扩展位：本故事不再往顶栏放东西。位置标识与切换器取消（D-26 顶栏只留全局入口），平台缺口「AdminLayout 在弹性占位之前的扩展位」与本故事无关。
- 按身份命名并绑定本机库（[US-035](../../../../requirements/stories/core/US-035-identity-bound-local-database.md)）、会话层的离线身份与跨标签页退出（[US-237](../../../../requirements/stories/adapter/US-237-supabase-session-layer.md)）：已有，[ADMIN-US-222](ADMIN-US-222-identity-bound-local-databases.md)、[ADMIN-US-223](ADMIN-US-223-platform-supabase-session.md) 已接入。
- 在路由子树里换绑 AiaoRX 实例、实体类反复克隆：[ADMIN-US-226](ADMIN-US-226-tech-validation-platform-gap-stories.md) 的 V1 已通过（缺口 15 不立项，证据登记在根 [US-240](../../../../requirements/stories/framework/US-240-swap-rx-instance-on-identity-change.md)）。工作台路由与 `/local/…` 子树各自提供自己的库，做法同空间子树。

## 验收标准

| #   | 前置条件                                                                                                                                                                     | 操作                                                                                                                                                                            | 预期结果                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | 状态 |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 账号甲是工作台的管理员，账号乙是只读成员，此设备都完成过工作台的首次载入；在线                                                                                               | 分别登录，查看地址、顶栏与账号菜单；再分别打开旧地址 `/s`                                                                                                                       | 两个账号登录后都直接进入工作台的首页（ADMIN-US-247 交付前是第一个实体页），不经过选择空间或团队的页面，地址里没有工作台标识；顶栏没有空间切换器、位置标识与「接受邀请…」，账号菜单里没有空间清单（D-25 取消）；打开 `/s` 同样到工作台的首页                                                                                                                                                                                                                                                   | ✅   |
| 2   | 只读成员与管理员各一次；此设备从未进入工作台，主干已有数据；另做一次，在载入中途断网                                                                                         | 登录后打开站点根，等载入完成；经账号菜单进入本机数据，再点横幅上的「回到工作台」。断网的那次：恢复联网后先等待，再点「重试」                                                    | 载入期间显示载入中，不显示任何记录，顶栏没有同步组；完成后侧栏是工作台的菜单，逐项与路由清单相同，成员页的菜单项只在管理员的侧栏出现；顶栏出现同步组，协作页原有的团队切换与分区页签不再出现。回到工作台时不再载入，也不下载主干版本。断网的那次停在载入页，写明原因并给出「重试」；恢复联网本身不触发下载，点「重试」后载入完成                                                                                                                                                              | ✅   |
| 3   | 同一账号在工作台有 2 条未推送的修改，并有一条已发出、尚未返回的云端请求；另一个标签页也停在工作台                                                                            | 经账号菜单进入本机数据；其间那条请求的回执到达，另一成员在工作台产生一条给我的通知；停留后点横幅上的「回到工作台」                                                              | 进入本机数据：地址、侧栏与数据都是本机数据的，页面上没有同步组与 ↑N；回执与新通知到达时，本机数据的页面与记录不变。回到工作台：2 条未推送的修改都在，那条请求可以按原请求确认结果，不重复生效，新通知可见。另一个标签页始终停在工作台                                                                                                                                                                                                                                                         | ✅   |
| 4   | 在工作台打开了一条变更请求，当前分支有未推送的修改                                                                                                                           | 刷新；在新标签页打开同一地址；把地址发给工作台的另一名成员打开                                                                                                                  | 刷新与新标签页都回到同一条变更请求与同一条分支，未推送的修改都在，不需要重新选择分支或变更请求。另一名成员打开的是同一条变更请求，看不到我未推送的修改。有效会话下，已验证且未锁定的本机副本在云端目录返回前即可查询，不弹进入工作台的模态框，也不显示启动提示                                                                                                                                                                                                                                | ✅   |
| 5   | 此设备完成过工作台的首次载入（另做一次：首次载入中途断网，没有完成）；三种情形：离线，本机记下的身份未过期；离线，身份已过期，另一个标签页仍开着工作台；在线，已主动退出账号 | 前两种在新标签页打开工作台的一个页面地址，第二种随后恢复联网并从登录入口登录同一账号；第三种打开该地址后重新登录同一账号                                                        | 第一种：外壳与工作台的页面可用，写明离线；首次载入没有完成的那次显示「首次进入需要联网」，不空白、不报错、不显示已载入的部分。第二种：新标签页不显示工作台内容，写明需要联网重新登录，登录入口保留，写明离线时无法登录、需要联网重新登录，不因另一个标签页仍开着而放行；恢复联网后入口不刷新即可用，登录并在线确认仍是成员后显示工作台，未推送的修改仍在。第三种：先到登录页，登录后回到该地址；主动退出已清除此设备上的副本与本机记录（ADMIN-US-234 退出清理修订），只在此设备的修改不再存在 | ✅   |
| 6   | 三种情形：工作台的成员；不是成员的账号；不是成员的账号，地址带一条发给本账号邮箱的有效邀请                                                                                   | 分别打开旧地址 `/collaboration`、`/s`、`/s/〈原空间标识〉/pulls` 与 `/s/〈原空间标识〉/pull/〈变更请求标识〉`；之后查看侧栏与账号菜单，并以管理员新建一条邀请                   | 成员：`/collaboration` 与 `/s` 到工作台的首页，`/s/〈原空间标识〉/pulls` 到 `/pulls`，`/s/〈原空间标识〉/pull/〈变更请求标识〉` 到 `/pull/〈变更请求标识〉` 的同一条变更请求（变更请求的地址按 D-33）。不是成员：这些地址都到「还不是成员」页，可以从邀请链接加入，账号没有因登录成为工作台的管理员。带邀请：到「还不是成员」页并带出这条邀请，确认后加入并进入工作台。侧栏与账号菜单里不再有「团队协作」入口；新邀请链接是站点根加邀请片段，地址里没有工作台标识                             | ✅   |
| 7   | 不是成员的账号的有效会话；另一个账号曾是工作台的成员、已被移出，此设备留有它锁定的副本；都在线                                                                               | 两个账号分别打开站点根与 `/pulls`；再绕过界面，用不是成员的账号的会话直接读取工作台的成员、主干版本与记录，并向命令入口发一条推送                                               | 不是成员的账号两次都到「还不是成员」页；曾是成员的账号两次都到无权访问页，不显示要求重新登录的锁定页；两者都不显示任何工作台数据。直接读取得不到任何行，命令被服务端拒绝，工作台数据无变化                                                                                                                                                                                                                                                                                                    | ✅   |
| 8   | 先在本机数据打开过一个页面，再回到工作台；工作台的表单里有未保存的输入                                                                                                       | 依次尝试：经账号菜单进入本机数据；点浏览器后退回到之前的本机数据页面                                                                                                            | 两次都被拦下，仍停在工作台的原页面，焦点回到那个表单，并提示先保存或取消；保存或取消后离开成功                                                                                                                                                                                                                                                                                                                                                                                                | ✅   |
| 9   | 页签栏按偏好持久化在本机；账号甲在此设备打开过工作台的两个页面与本机数据的一个页面                                                                                           | 在同一个浏览器里退出甲、登录账号乙，查看页签栏；乙退出后甲重新登录                                                                                                              | 乙的页签栏里没有甲打开过的工作台页面的页签；甲重新登录后页签栏里同样没有这些页签，登录后到工作台的首页                                                                                                                                                                                                                                                                                                                                                                                        | ✅   |
| 10  | 此设备在线打开过本机数据的一个实体页（`/local/entities/…`）与 `/local/search`；离线，本机记下的身份未过期                                                                    | 关闭全部标签页后，在新标签页分别打开这两个地址，在实体页新增并保存一条记录并刷新                                                                                                | 两个页面可用，记录与离线前相同，新增的记录保存成功、刷新后仍在；页面顶部是「本机数据（未同步）」横幅，页面上没有同步组                                                                                                                                                                                                                                                                                                                                                                        | ✅   |
| 11  | 三端                                                                                                                                                                         | 以 Angular、React、Vue 三个应用为目标运行同一份进入工作台、首次进入、往返本机数据、刷新恢复、离线冷启动、页签、旧地址、「还不是成员」与无权访问的用例，界面语言中文与英文各一遍 | 结果一致；三端的路由清单、侧栏菜单与本机数据子树逐项相同，任一端缺一个地址或菜单即失败                                                                                                                                                                                                                                                                                                                                                                                                        | ✅   |
| 12  | 账号的本机数据里有记录；在线                                                                                                                                                 | 在工作台页面打开账号菜单，点「本机数据（未同步）」；依次打开本机数据的概览、一个实体页、搜索与备份；再在其中一页只用键盘走到横幅，点「回到工作台」                              | 账号菜单里有「本机数据（未同步）」，点它到 `/local`；本机数据的页面都在 `/local/…` 下，侧栏是本机数据的菜单，链接都在 `/local/…` 下；每个页面顶部常驻同一条横幅，写明这是本机数据（未同步）、只在此设备、不进入工作台，读屏可读，页面上没有同步组；「回到工作台」到工作台的首页                                                                                                                                                                                                               | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据（三端浏览器用例都在 `packages/collaboration/e2e/shell/` 下，带 bilingual 标签，react、angular、vue 与 react-en、angular-en、vue-en 六个项目跑同一份文件）：

- 复验入口：`pnpm nx run rx-admin-template-fullstack-e2e:e2e --output-style=static -- space-routes space-session first-load`（三端各跑一遍并比对结果，ADMIN-US-225 AC#7）；单测 `pnpm nx test admin-collaboration`。
- AC#1：`space-routes.spec.ts` 的「登录后直接进入工作台的首页……（AC#1）」，管理员与只读成员各一次，含旧地址 `/s`。
- AC#2：`space-routes.spec.ts` 的「首次进入载入完成后经账号菜单去本机数据、再点横幅回到工作台……（AC#2）」（管理员与只读成员各一次，回到工作台不再载入、不再发下载主干版本的请求）与「侧栏是工作台的菜单……（AC#2、AC#11）」（菜单逐项与路由清单相同、成员页只在管理员的侧栏出现、没有团队切换与分区页签）；载入期间的载入中、没有记录与同步组、断网停在载入页并给出「重试」、恢复联网不触发下载，由 `first-load.spec.ts` 的「首次载入的进度……」「载入中断……」承担。
- AC#3：`space-routes.spec.ts` 的「工作台与本机数据之间往返……（AC#3）」：推送在途时再存 2 条，经账号菜单进入本机数据，回执到达、另一名成员评论我的变更请求；本机数据的页面与记录不变、没有同步组与分支芯片；回到工作台后推送按原请求确认成功、只发出过一次上传、云端只多一个版本，2 条未推送的修改与新通知都在，另一个标签页始终停在工作台。
- AC#4：`space-routes.spec.ts` 的「刷新与新标签页回到同一条变更请求与同一条分支……（AC#4）」，含未推送数与列表里的记录、另一名成员看不到未推送的修改；回到库里当前的分支另有单测 `src/client/controller.spec.ts` 的「刷新后回到原位……」。
- AC#5 ✅：第一种与第三种情形、没有完成首次载入的离线进入分别是 `space-session.spec.ts` 的「离线：此设备载入过的工作台在新标签页可用……（AC#5 的第一种与第三种）」与「离线且此设备没有完成过工作台的首次载入……（AC#5）」；第二种情形是同文件的「离线、本机记下的身份已过期、另一个标签页仍开着工作台……（AC#5 的第二种）」，断言新标签页被全站登录门禁带到登录页、不显示工作台内容、写明离线时无法登录、恢复联网后不刷新入口即可用、登录后回到原地址且未推送的修改仍在。产品已定：过期身份离线打开时由全站登录门禁带到全局登录页，那里的登录按钮是原生停用，AC 按这一行为写，不要求「可聚焦但停用」。
- AC#6：`space-routes.spec.ts` 的「旧地址：……（AC#6）」（成员，含侧栏与账号菜单没有团队协作入口、新邀请链接是站点根加片段）与「不是成员：……（AC#6、AC#7）」（不是成员与带邀请两种）。
- AC#7：`space-routes.spec.ts` 的「不是成员：……（AC#6、AC#7）」（直接读取得不到行、命令被拒绝）与「曾是成员、此设备留有锁定的副本：……（AC#7）」。
- AC#8：`space-session.spec.ts` 的「编辑界面有未保存的输入：……（AC#8）」，两种离开都被拦下、焦点回到表单、取消后离开成功；离开守卫另有单测 `src/client/space-leave.spec.ts`。
- AC#9：`space-session.spec.ts` 的「退出后在同一浏览器登录另一个账号：……（AC#9）」。
- AC#10：`space-session.spec.ts` 的「本机数据子树离线可用：……（AC#10）」：在线存下的记录离线后相同，离线新增并刷新后仍在、顶部是横幅、没有同步组、登录页离线打不开；离线外壳另有单测 `src/client/offline-shell.spec.ts`、`src/client/collaboration-sw.spec.ts`。用例在同一个页面里整页重新打开地址，没有逐个关闭标签页。
- AC#11：以上用例在六个项目上结果一致，路由清单、侧栏菜单与本机数据子树的逐项比对在「侧栏是工作台的菜单……」与「本机数据（未同步）……」两条里；其中 AC#5 的「可聚焦」一项见上，不是三端差异。
- AC#12：`space-routes.spec.ts` 的「本机数据（未同步）：……（AC#12、AC#10 的在线部分）」：账号菜单入口、`/local/…` 下的各页与菜单链接、横幅文字与读屏区域、没有同步组、只用键盘走到「回到工作台」。

## 交付阶段

1. 步骤一，站点根路由与进入：路由清单挂到站点根，工作台守卫与工作台布局（取部署里唯一的工作区、换库、进入即开库与首次载入），`/s`、`/s/…`、`/collaboration` 重定向，邀请链接改以站点根为基地址，不可进入页的 `not-member`、`no-access`、`load-failed`；下线空间切换器、空间列表页、位置标识 `shell-location` 与上次位置。开发环境随这一步改：开发种子 `scripts/dev/prepare.mjs` 由两个空间改为一个工作台（初始档为可信初始化的默认档需要审核），开发导航 `scripts/dev/dashboard.mjs` 只列这一个工作台与它的主干保护；产品 [README](../../../README.md) 的「本地整套开发环境」「团队空间」两节改写为一个工作台；[ADMIN-US-225](ADMIN-US-225-fullstack-acceptance-base-evidence-continuity.md) 的种子与全栈基座要覆盖两种进入主干的流程时改为切换主干保护，涉及的 225 AC 在同一个 PR 里旁注。对应 AC#1、AC#2、AC#4、AC#6、AC#7，以及 AC#11 的路由与菜单部分。
2. 步骤二，本机数据子树：`/local/…` 子树与本机数据的菜单、账号菜单入口、常驻横幅、`/dashboard`、`/search`、`/backup` 的过渡重定向、离开工作台的未保存拦截、换账号时关掉工作台页面的页签、工作台与本机数据之间的往返隔离。对应 AC#3、AC#8、AC#9、AC#12。
3. 步骤三，离线：离线外壳的应答范围改为工作台路由与 `/local/…`，工作台级的验证与锁定记录，`offline-first-entry` 与 `locked`，离线冷启动的各种情形。对应 AC#5、AC#10。

三步可以分开合入；全部 AC 通过后故事才标 Done。三步按改动清单实施顺序的第 2 步一起完成，不单独发布；之后由别的故事接替的行为列在技术笔记「之后会被接替的行为」，AC 只断言接替前后都成立的部分。

## 技术笔记

本节路径省略前缀 `rx-admin-template/`；`client/` 指 `packages/collaboration/src/client/`。

**路由**

- 三端路由表把路由清单挂到站点根。段名、所属菜单分组与所需分区来自协作包导出的一份清单（`client/space-directory.ts` 的 `spaceRoutes`），三端路由表与侧栏都从它生成。清单一次登记改动清单「信息架构」里的全部段（见 In Scope 第一条），页面与侧栏入口随各自的故事交付：实体页（ADMIN-US-238）、分支（ADMIN-US-253）、审计（ADMIN-US-259）、我的修改（ADMIN-US-231）、主干保护（ADMIN-US-243）、邀请成员与邀请记录（ADMIN-US-245）、概览与搜索（ADMIN-US-247）、备份（ADMIN-US-268）；页面交付之前该段不进侧栏。ADMIN-US-242 给清单的每一项加功能键，并加上应用层自定义页面的登记口；原定由 ADMIN-US-260 按同一份清单生成的工作树子树随 260 撤回（D-38）取消。
- 本故事交付时有页面的段：`changes` 与 `changes/:id`（变更请求）、`history`（今天历史与审计同页，ADMIN-US-259 交付 `audit` 后拆开）、`notifications`（ADMIN-US-265 移进铃铛后下线、旧地址重定向到变更请求页）、`members`（成员，ADMIN-US-241 改称「成员与权限」）。`entities/:namespace/:name`、`branches`、`audit`、`my-changes`（「我的修改」，侧栏入口带未推送条数）、`invite`、`invitations`、`protection` 已在清单里登记，页面由对应故事交付。旧地址 `/s/〈空间标识〉/changes`、`/s/〈空间标识〉/changes/:id` 分别重定向到 `/changes`、`/changes/:id`，其余段同理。`/` 不是清单里的段：ADMIN-US-247 交付前重定向到第一个实体页，之后是概览。AC#2 与 AC#11 按清单比对菜单，清单增减段时用例不用改断言。
- 本机数据原来占用的 `/`、`/dashboard`、`/entities/…`、`/search`、`/backup` 让给工作台：本机数据移到 `/local/…`（见下文「本机数据子树」），`/entities/…` 起是工作台的实体页；`/dashboard`、`/search`、`/backup` 在 ADMIN-US-247、ADMIN-US-268 交付前重定向到 `/local/` 下的同名页面。
- 变更请求的地址是 `/changes` 与 `/changes/:id`。选中的变更请求与路由参数双向同步（`client/pr-view.ts` 的 `PullRequestView.selected`），详情里的页签不进地址。在线成员的「正在查看」（`controller.trackPresence()`）照旧，在线成员留在变更请求页的页眉（D-26）。
- 工作台不进地址：服务端的工作区维度保留，部署里固定一个工作区（`admin_workspaces` 的一行，`team_id` × `app_id`），守卫取部署里唯一的那个工作区；离线时取此设备本机记录里该身份进入过的那一个。旧地址 `/s/〈空间标识〉/<段>` 只取段名、查询参数与片段，空间标识不再解析，`parseSpacePath()` 只为重定向保留。一个部署里多出的工作区不处理（[D-29](../../decisions.md#d-29多标签页写入待确认请求与本机库下线按-git-的做法收口) 第 6 项、[C13](../../collaboration-contract.md#多出的工作区)「多出的工作区」）：遗留的多余工作区由部署方自行清理，客户端照旧按团队标识与应用标识的顺序取第一个，旧地址里的工作台标识照旧忽略，不为此另做部署预检拒绝或「标识不符」的说明页。分支不进地址：恢复的是工作台库里当前激活的分支，它持久在库里、各标签页共用（C08）。
- 守卫顺序：全站登录门禁（三端 `shell/auth-gate.ts` 的 `requireLogin`）之后是工作台守卫（由空间守卫改成，三端同名），只挂在工作台路由上，`/local/…` 不经过它。守卫判定能否进入（是否成员、离线时此设备是否完成首次载入、本机副本是否锁定），按结果放行或落到不可进入页；开库不在守卫里做，见下面「换库的先后」。React 用路由 `loader`，Angular 用 `canActivate`，Vue 用路由级 `beforeEnter`。
- 库的提供：工作台布局把注入的库换成工作台的本机库，`/local/…` 的布局提供本机数据的库。React 嵌套 `AiaoRxProvider`；Angular 在路由级 `providers` 重新提供 `AiaoRx` 与 `Dialog`（原因见 `apps/angular/src/app/pages/space-database.ts` 的注释：不重新提供时对话框读到根注入器里的库）；Vue 在包裹组件里 `provideAiaoRx`。
- 换库的先后：在工作台与本机数据之间往返时，原页面先卸载，再关原库，然后开新库（现有约定「编辑界面先卸载，之后才切分支或关库」）。React 的 `loader` 早于旧页面卸载运行，所以守卫只做判定，开库放在布局挂载时。
- 工作台布局以库实例为键重建页面出口：重新打开工作台的本机库（ADMIN-US-236 的重新载入）之后，出口里的页面整体卸载再挂上，不留旧库的引用。ADMIN-US-249 在键里加上当前平台分支，ADMIN-US-250 的跟随与 ADMIN-US-236 的修复都依赖这一点。
- 工作台布局在挂载前把 `createTeamDatabase`、`importAnonymous`、`labels` 登记给 ADMIN-US-227 的内核，`signIn` 回到当前的工作台地址；外壳根组件不导入团队库工厂。首屏：工作台路由进入时动态加载内核；`/local/…` 与登录页不加载内核，ADMIN-US-227 的首屏约束改按 `/local/…` 判定。
- 侧栏在布局的 Provider 之外渲染：工作台路由下按路由清单与内核的授权快照生成工作台菜单，不读 `useAiaoRx()`；`/local/…` 下是本机数据的菜单。命令面板的记录搜索来源（三端 `shell/record-search.ts`）查的是本机数据的库，只在 `/local/…` 下登记；工作台的搜索归 ADMIN-US-247。
- 外壳页签按地址持久化（平台 `tabs-store.ts`，存储键是 `<前缀>.tabs`，不含用户标识；偏好可选会话级或本机）。页签标题由平台按地址取菜单项的名称（`layout/menu.ts` 的 `menuTitleOf()`），不含变更请求标题。
- 页签随账号隔离：页签栏是设备共用的（前缀 `aiao.workbench` 按设备共用，ADMIN-US-222），工作台地址里可能有变更请求标识与记录筛选。三端外壳在会话层报告身份变化（退出账号，或登录为另一个用户）时，经外壳的关闭页签接口关掉工作台路由（站点根与路由清单里的段）的全部页签，`/local/…` 的页签不动（同一组地址、内容按账号隔离）；判定由 `closeSpaceTabs()` 改写。同一账号重新登录后不恢复这些页签，登录后到工作台的首页。

**进入、离开与往返（在 ADMIN-US-227 的内核之上）**

- ADMIN-US-227 的 `enterSpace({ teamId, appId })` / `leaveSpace()` 由路由触发：进入工作台路由时进入部署里唯一的工作区，进入 `/local/…` 或退出账号时离开。
- 进入即开库：进入工作台时对所有持有 `read` 的成员打开工作台的本机库（`TeamTasks.attach()`）。开库之后按本机的工作台记录判断是否首次进入：是，则把主干载入本机主干镜像；否，则不发起任何下载，之后只由用户点拉取（C07）。载入走 `client/team-tasks.ts` 里拉取共用的逐页导入例程 `pull()`，不另写一套：它在主干每导入一页后记下 ADMIN-US-230 的工作台级字段「本机主干头」，所以首次进入之后 ↓N 与 ADMIN-US-258 的「尚未拉取到此设备」都读得到值。「已载入完成」的标记在最后一页导入成功之后才写下；没有这个标记时再次进入按首次进入处理，`pull()` 以本机主干头为已知版本，已导入的版本不重下。载入中途失败停在不可进入页的「载入失败，可重试」，不放行到页面；重连与回到前台不自动重试（C07 不允许由重连导入版本），只由用户点「重试」或重新进入。载入期间与载入失败时不放行到页面、不显示任何记录，由本故事 AC#2、AC#5 验收；进度数字与断点续传由 ADMIN-US-239 验收。
- 首次载入进入 ADMIN-US-250 的独占段（与拉取同一把跨标签页锁）：另一个标签页同时进入时等待并显示载入中，不重复下载。本故事先于 ADMIN-US-250 合入时，这一条随 ADMIN-US-250 生效，本故事的 AC 不覆盖两个标签页同时首次进入。
- 首次载入期间顶栏没有同步组（AC#2）：内核进入工作台时写给位置信号（`client/shell-location.ts`）的工作台带「载入中」状态，同步组宿主见到这个状态不挂同步组；最后一页导入成功、写下「已载入完成」后清除，同步组随之出现。停在 `load-failed` 时同样不挂。之后的进入不需要载入，信号不带这个状态。所以首次载入不进 ADMIN-US-227 的停用原因表，推送与拉取不以「正在载入」停用；ADMIN-US-239 的进度页沿用这条。
- 首次载入之后库停在哪条分支由 ADMIN-US-249 定（所有成员常驻主干头上的一条工作分支）。ADMIN-US-249 合入之前，没有打开自己分支的成员停在主干镜像上，写入口必须整体停用，见 ADMIN-US-238 的技术笔记。
- 往返的隔离沿用控制器的纪元：离开工作台时推进 `generation`，`current()` 丢弃旧纪元的结果，`WorkspaceFeed.stop()` 离开实时频道；回到工作台时重新进入。AC#3 的用例由现有「两个空间之间切换保留本机分支并隔离查询、通知与在线成员」改写为工作台与本机数据之间的往返。↓N 由 ADMIN-US-230 交付、由 230 的 AC 验收，本故事的 AC 不断言 ↓N。
- 待确认请求今天是每个标签页、每个账号一个槽（`sessionStorage` 的 `admin-collaboration-pending:<用户>`，`controller.pending()`）。请求在途时离开工作台，回执到达时纪元已变，`executeCommand()` 按「上下文已切换」保留这条记录，回到工作台后按原幂等键确认结果。「确认或重试」今天经 `replayPending()` 直接调用 `selectWorkspace(pending.workspace)`，路由驱动之后改为先导航回工作台、由路由进入，再按原幂等键重放，地址与控制器不会停在两处。按分支收窄归 ADMIN-US-232。
- 未保存输入：离开工作台路由的导航守卫（React `useBlocker`、Angular `canDeactivate`、Vue `onBeforeRouteLeave`，判定在 `client/space-leave.ts`）读内核的未保存状态；「定位到表单」用实体页登记的定位函数（ADMIN-US-238）。工作台内页面之间的离开由 ADMIN-US-238 AC#4 验收。

**本机数据子树**

- 本机数据（未同步）的页面移到 `/local/…`：`/local`（开始页，今天的三端 `pages/start-page.*`）、`/local/dashboard`、`/local/entities/:namespace/:name`、`/local/search`、`/local/backup`。侧栏在这个子树里是本机数据的菜单（三端 `shell/workbench-menu.*` 以 `/local` 为基地址生成），页面里的站内链接（开始页、概览、搜索结果、备份）一并加前缀；实体页基地址的参数化由 ADMIN-US-238 交付。
- 入口：账号菜单（`client/account-menu.ts`）新增「本机数据（未同步）」，到 `/local`；工作台的侧栏不列本机数据。
- 横幅：`/local/…` 的布局在页面出口上方常驻一条横幅，标识 `local-data-banner`，写明这是本机数据（未同步）、只在此设备、不进入工作台，给出「回到工作台」（到 `/`）。横幅不能关闭，读屏可读。它是轻量入口（`auth.ts`）导出的一份原生 DOM，约定同 `mountAccount()`，三端各一个薄宿主，词条进 `messages.ts`。
- `/local/…` 不加载内核，与今天的本机数据路由相同：页面上没有同步组，D-26 的状态栏不显示分支与未推送数。
- ADMIN-US-267 下线本机库时，`/local/…` 子树、账号菜单的入口与横幅一并删去；旧数据不打开、不迁移、不删除（D-25 第 6 项）。

**下线的部分**

- 空间切换器（`client/space-switcher.ts`，标识 `space-switcher`）与它的「接受邀请…」；从邀请链接加入改在「还不是成员」页（ADMIN-US-240、ADMIN-US-245）。
- 顶栏的位置标识（`client/shell-location.ts` 里的位置标识部件与三端宿主 `shell/shell-location.*`，标识 `shell-location`；D-26 顶栏只留全局入口）。位置信号保留，取值为工作台或本机数据，同步组宿主与账号菜单的角色行（ADMIN-US-241）读它。
- 空间列表页 `/s`（三端 `pages/space-page.*` 的列表部分，`client/team-picker.ts` 的空间卡片与列表）；接受邀请表单留给「还不是成员」页。
- 空间清单与角色的读取和缓存、「最近进入的空间」与「各空间内最后停留的地址」（`client/space-directory.ts`）。账号菜单里的「我的角色」读工作台的授权快照（C12「一个工作台」，ADMIN-US-241），不读成员投影。

**邀请链接**

- `client/admin-view.ts` 以 `location.href` 为基调用 `client/invitation-link.ts` 的 `createInvitationLink()`；基地址改为站点根，新链接是 `/#join=…`，不含工作台标识。已发出的 `/collaboration#join=…` 与 `/s#join=…` 在重定向时保留片段落到 `/`，不是成员的账号由守卫带到「还不是成员」页并带出这条邀请。未登录时，三端门禁 `shell/auth-gate.ts` 的 `loginUrl()` 今天把含片段的原地址整体编码进登录页的 `redirect` 查询参数，令牌会出现在查询串里；这个缺陷由 [ADMIN-US-245](ADMIN-US-245-role-based-invite-landing-card.md) 修复，本故事不改门禁，AC#6 的邀请情形在已登录状态下验收。

**不可进入的说明页**

- 一个组件，标识 `space-unavailable` 带 `data-reason`。本故事交付五种原因：`not-member`、`no-access`、`offline-first-entry`、`locked`、`load-failed`；后续故事在同一组件上追加：ADMIN-US-242 的 `missing-permission`、`grants-unknown`（功能级的「需要某角色」页），ADMIN-US-250 的 `locks-unavailable`（浏览器不支持跨标签页锁），ADMIN-US-234 的 `removed`（工作台副本已从此设备移除）。`offline-first-entry` 覆盖离线时此设备从未进入、以及进入过但没有「已载入完成」标记两种（C08：首次载入尚未完成时离线不可进入，不显示半截数据）。
- `not-member` 就是「还不是成员」页（C12「一个工作台」）：不是成员的账号登录后只看到这一页，不显示任何工作台数据。本故事交付时页面内容是现有的接受邀请表单（`client/team-picker.ts`）与「需要先接受邀请，登录不会自动成为管理员」（ADMIN-US-202 AC#2）；ADMIN-US-240 换成「还不是成员」的说明，ADMIN-US-245 把接受表单换成粘贴邀请链接的输入框（`invite-paste`）与落地卡片，两者都在这一页。AC#6、AC#7 只断言两者都成立的部分（到达这一页、能从邀请链接加入、账号没有成为管理员），页面的文字与表单的样子不进 AC。
- `no-access` 是无权访问页：曾是成员、已被移出或停用，或从账号菜单主动退出了工作台（ADMIN-US-272，`workbench-leave`），此设备留有该身份锁定的副本。本故事只写明已不是工作台的成员；ADMIN-US-233 补上此设备保留的未推送项数与两条出路，ADMIN-US-272 加上「已退出」的写法。
- `locked` 沿用 C01 的矩阵：会话过期或主动退出后，本机副本保留但不展示，联网确认同一用户仍是成员后才解锁；不读其他标签页的内存。
- 判定的先后：在线时以服务端为准，读不到部署的工作区即不是成员：此设备留有该身份锁定的副本为 `no-access`，否则为 `not-member`；两者都不放行，曾是成员的人也不显示要求重新登录的 `locked`。在线且是成员时，本机副本锁定则联网确认后解锁、放行。离线时只看本机记录：锁定为 `locked`，没有「已载入完成」标记为 `offline-first-entry`，其余放行。
- 每种原因都给出下一步：`not-member` 从邀请链接加入；`no-access` 的出路由 ADMIN-US-233 给出；`offline-first-entry` 写明首次进入需要联网；`locked` 给出登录入口，离线时入口保留、可聚焦但停用并写明需要联网重新登录，恢复联网后不刷新即可用；`load-failed` 给出「重试」。原来的「回到空间列表」（`space-unavailable-to-spaces`）取消。

**离线外壳**

- `client/offline-shell.ts` 的注册范围是站点根 `/`，脚本在站点根（三端的拷贝配置不变）。`collaboration-sw.js` 的导航应答换成两类地址：工作台路由（站点根与路由清单里的段）与 `/local/…`；旧地址 `/s`、`/s/…`、`/collaboration` 同样应答，由客户端重定向。各类共用一份外壳文档、一个固定的缓存键。登录页与其他地址不应答，离线时照旧打不开。资源仍只缓存同源、不带查询参数的静态资源，`/collaboration-api` 与其他业务请求不经缓存。缓存名升版，激活时清掉旧缓存。
- 离线入口：工作台地址与 `/local/…` 地址（页签栏、书签或历史记录里的）。本机数据页面离线能打开哪些，取决于在线时缓存过的资源：本机数据与工作台的实体页是同一个页面组件，ADMIN-US-239 的预取一并覆盖；概览、搜索、备份等页面在线打开过一次后可离线打开。
- `prepareOfflineShell()` 由内核在开库之后调用，结果写在工作台布局根元素的 `data-offline-ready`。`/local/…` 不加载内核：协作包只含 `client/offline-shell.ts` 的子入口，三端在本机数据的库连接成功后动态导入并调用同一个函数。
- `/local/…` 离线冷启动时，全站登录门禁按会话层的离线身份判定，与在线打开时相同；本机数据的库不按工作台锁定，没有 `locked` 与 `offline-first-entry` 这两种情形。
- 离线能否解锁按工作台记：本机记录有工作台级的「上次在线验证时间、是否锁定」，沿用 C01 的判定（`TeamTasks.coldRestore()` 的口径）。只读成员也有记录。这些工作台级字段与首次载入标记各放在单独的 `localStorage` 键里，不与分支条目共用一个键（ADMIN-US-249 把本机记录改为按条目分键）。首次联网进入工作台时建立这些记录。ADMIN-US-252 读同一份记录里的「已载入完成」标记。

**协作页分区搬进工作台路由**

- `mountCollaboration()` 按分区挂载，三端各一个薄页面组件；页头的团队切换与分区页签不再出现，分区由侧栏菜单与地址表达。
- 页头里尚未被接替的两件东西随页面保留：在线成员下拉留在变更请求页页眉（D-26），「刷新团队状态」由 ADMIN-US-230 下线。在线状态由 ADMIN-US-227 的状态标识承担。
- 「成员」菜单沿用今天的判定（持有 `manage`，`client/chrome.ts` 的 `canManage()`），读工作台本机库的授权快照（`useSpaceAccess()`）。没有 `manage` 的成员直接打开成员页地址时回到工作台的第一个页面；本故事的 AC 不断言这次回跳。ADMIN-US-242 交付后改为停在原地址、显示 `missing-permission` 说明页，其余显隐也归 242。
- 账号菜单（`client/account-menu.ts`）没有「团队协作」入口与 `collaborationPath` 选项；三端侧栏没有 `collaboration` 菜单项（标识 `collaboration-nav-link`）与词条 `nav.collaboration`。

**之后会被接替的行为**

下面这些是本故事交付时的样子，由后续故事改写；它们不进 AC，接替的故事交付时直接改实现与用例，不改本故事的 AC。

- 路由清单：`notifications` 段（ADMIN-US-265 移进铃铛）、`history` 含审计（ADMIN-US-259 拆出 `audit`）、菜单项叫「成员」（ADMIN-US-241 改称「成员与权限」）。
- `/` 在 ADMIN-US-247 交付前落到第一个实体页；`/dashboard`、`/search`、`/backup` 在 ADMIN-US-247、ADMIN-US-268 交付前重定向到 `/local/…` 的同名页面。
- 「还不是成员」页的内容是现有的接受邀请表单与旧空态文字（ADMIN-US-240 换成说明，ADMIN-US-245 换成粘贴框与落地卡片）；无权访问页只写已不是成员（ADMIN-US-233 补上保留的未推送项数与出路）。
- 没有 manage 的成员直达成员页时回到第一个页面（ADMIN-US-242 改为停在原地址并显示 `missing-permission`）。
- 变更请求页页眉的「刷新团队状态」（ADMIN-US-230 下线）。
- 本机数据子树、账号菜单入口与横幅（ADMIN-US-267 下线本机库时删去）。

**三端对称**

- 不可进入页、横幅与各分区内容是协作包里的一份原生 DOM；路由表、守卫、布局与 Provider 各端原生，由同一份路由清单生成。
- 对称性用例扫描三端的路由表与菜单：段名、菜单标识与顺序和清单逐项相同，`/local/…` 子树三端相同，做法同 ADMIN-US-227 的对称性测试。浏览器用例放在 ADMIN-US-225 的三端外壳用例目录，三个 Playwright 项目跑同一份文件。

**用例迁移**

- `packages/collaboration/e2e/shell/space-routes.spec.ts` 与 `e2e/shell/space-session.spec.ts` 改到站点根与 `/local/…` 的地址，切换器的用例改为 AC#1 的反向断言。`packages/collaboration/e2e/collaboration.spec.ts` 的「两个空间之间切换保留本机分支并隔离查询、通知与在线成员」改写为工作台与本机数据之间的往返（AC#3），「离线冷启动只恢复有效授权的空间；授权过期锁定并保留修改，主动退出清除此账号在此设备的副本与分支记录」迁到工作台地址（承载 ADMIN-US-202 AC#3、ADMIN-US-204 AC#5、ADMIN-US-206 AC#7 与 C01 矩阵），登记进 ADMIN-US-228 的迁移清单。用例里每次刷新后的「重新选团队、重新打开任务」两步删除，改为断言直接回到原位。
- AC#7 的直接调用用 ADMIN-US-225 的共享助手（以页面里的会话调用命令入口与只读投影）。
- ADMIN-US-225 的全栈基座与种子由两个空间改为一个工作台，需要覆盖两种进入主干的流程时切换主干保护（改动清单「开发与验收环境」）。
- ADMIN-US-227 的 AC#1、AC#2 改经工作台路由与 `/local/…` 定位。227 AC#4 里「没有编辑权」一种的浏览器证据随本故事补上：只读成员进入工作台即开库，推送保留、停用并写明原因。

**需在 ADMIN-US-226 验证**

- V1（已通过）：三端在路由子树里换绑库，往返后旧库已关闭、实体类重新克隆且不报重复注册；工作台路由与 `/local/…` 子树沿用同一做法。
- V3（加协调后通过）：两个标签页开同一个工作台本机库时的并发。是否限制只有一个标签页可编辑已由 [D-29](../../decisions.md#d-29多标签页写入待确认请求与本机库下线按-git-的做法收口) 第 1 项定案：不限制，多标签页照常并行编辑，落点与冲突由平台的写入前置条件保证（根 US-333、US-547，归 ADMIN-US-250）；AC#3 里「另一个标签页始终停在工作台」不变。

## 实现文件

- `rx-admin-template/apps/react/src/app/router.tsx`、`rx-admin-template/apps/angular/src/app/app.routes.ts`、`rx-admin-template/apps/vue/src/app/router.ts` —— 路由清单挂到站点根；本机数据的路由移到 `/local/…` 子树；`/s`、`/s/:space/*`、`/collaboration` 重定向到工作台的同名页面；`/dashboard`、`/search`、`/backup` 的过渡重定向。
- `rx-admin-template/apps/react/src/app/app.tsx`、`rx-admin-template/apps/angular/src/app/app.ts`、`rx-admin-template/apps/vue/src/app/app-layout.vue` —— 侧栏按工作台路由与 `/local/…` 切换菜单；`headerStart` 不再挂位置标识与切换器；本机记录搜索来源只在 `/local/…` 下登记。
- `rx-admin-template/apps/react/src/app/shell/workbench-menu.tsx`、`rx-admin-template/apps/angular/src/app/shell/workbench-menu.ts`、`rx-admin-template/apps/vue/src/app/shell/workbench-menu.ts` —— 工作台菜单按路由清单生成；本机数据的菜单以 `/local` 为基地址。
- `rx-admin-template/apps/react/src/app/shell/`、`rx-admin-template/apps/angular/src/app/shell/`、`rx-admin-template/apps/vue/src/app/shell/` —— 工作台守卫与工作台布局（由空间守卫、空间布局改成：换库、以库实例为键重建页面出口、离开守卫）、`/local/…` 的布局与横幅宿主及其单测；位置标识宿主 `shell-location.*` 删除；身份变化时关掉工作台页面的页签；`/local/…` 在本机数据的库连接后调用离线外壳的准备函数。
- `rx-admin-template/apps/react/src/app/pages/space-page.tsx`、`rx-admin-template/apps/angular/src/app/pages/space-page.ts`、`rx-admin-template/apps/vue/src/app/pages/space-page.vue` —— 空间列表页下线，分区页改挂站点根；`pages/start-page.*` 移到 `/local`、链接加前缀；`pages/collaboration-redirect.*` 改为重定向到 `/` 并保留片段。
- `rx-admin-template/apps/react/src/app/i18n/domain-messages.ts` 及 Angular、Vue 的同名文件 —— 去掉切换器、空间列表页与位置标识的词条，新增工作台菜单分组与本机数据菜单的词条。
- `rx-admin-template/packages/collaboration/src/client/mount.ts` —— 按分区挂载；待确认请求的提示不再写所属空间。
- `rx-admin-template/packages/collaboration/src/client/pr-view.ts` —— 选中的变更请求与路由参数同步。
- `rx-admin-template/packages/collaboration/src/client/space-switcher.ts` 及其单测 —— 删除。
- `rx-admin-template/packages/collaboration/src/client/shell-location.ts` —— 位置标识部件与 `shell-location` 删除；位置信号保留，取值为工作台或本机数据。
- `rx-admin-template/packages/collaboration/src/client/space-directory.ts` —— 路由清单与旧地址的解析保留；空间清单与角色的读取和缓存、上次位置删除；`closeSpaceTabs()` 改为关掉工作台路由的页签。
- `rx-admin-template/packages/collaboration/src/client/team-picker.ts` —— 空间卡片与列表删除，接受邀请表单留给「还不是成员」页。
- `rx-admin-template/packages/collaboration/src/client/space-unavailable.ts` —— 增加 `not-member`，`no-access` 改指曾是成员、此设备留有锁定副本的情形，去掉「回到空间列表」。
- `rx-admin-template/packages/collaboration/src/client/local-data-banner.ts`（新增）—— 本机数据的横幅，随轻量入口导出。
- `rx-admin-template/packages/collaboration/src/client/account-menu.ts` —— 新增「本机数据（未同步）」入口；没有「团队协作」入口。
- `rx-admin-template/packages/collaboration/src/client/controller.ts` —— 进入工作台即开库与首次载入；进入与离开由路由驱动；`replayPending()` 经路由回到工作台再重放。
- `rx-admin-template/packages/collaboration/src/client/team-tasks.ts` —— 开库对外；主干镜像的载入单独调用。
- `rx-admin-template/packages/collaboration/src/client/task-ledger.ts` —— 工作台级的验证与锁定记录、首次载入标记。
- `rx-admin-template/packages/collaboration/src/client/offline-shell.ts`、`rx-admin-template/packages/collaboration/public/collaboration-sw.js` —— 导航应答换成工作台路由与 `/local/…`，旧地址由客户端重定向；缓存名升版。
- `rx-admin-template/packages/collaboration/src/client/offline-shell.spec.ts`、`rx-admin-template/packages/collaboration/src/client/collaboration-sw.spec.ts` —— 应答工作台路由、`/local/…` 与旧地址，不应答登录页、不缓存业务请求，以及旧缓存清理的单测。
- `rx-admin-template/packages/collaboration/src/client/admin-view.ts` —— 邀请链接的基地址改为站点根。
- `rx-admin-template/packages/collaboration/src/reader.ts` —— 读部署里唯一的工作区；不再读本人在各空间的成员行。
- `rx-admin-template/packages/collaboration/src/messages.ts` —— 横幅、账号菜单入口与说明页的中英文词条；切换器与空间列表页的词条删除。
- `rx-admin-template/packages/collaboration/e2e/shell/space-routes.spec.ts`、`rx-admin-template/packages/collaboration/e2e/shell/space-session.spec.ts`、`rx-admin-template/packages/collaboration/e2e/collaboration.spec.ts` —— 用例改到站点根与 `/local/…`。
- `rx-admin-template/scripts/dev/prepare.mjs`、`rx-admin-template/scripts/dev/dashboard.mjs` —— 开发种子改为一个工作台（不再初始化 `directPushWorkspace`）；开发导航只列这一个工作台与它的主干保护。
- `rx-admin-template/README.md`（「本地整套开发环境」「团队空间」两节）、`rx-admin-template/packages/collaboration/README.md` —— 改为一个工作台、站点根路由与本机数据子树。

## References

- [统一工作台与外壳减负：改动清单](../../plans/unified-workbench-tasks.md)：信息架构（路由与公开标识）、开发与验收环境
- [同步、空间与分支体验重做：方案与实施计划](../../plans/sync-workbench-redesign-tasks.md)：角色与显隐（与改动清单冲突处以改动清单为准）
- [协作共享契约](../../collaboration-contract.md)：C01（会话矩阵不变）、C07（显式边界）、C08、C12（一个工作台）
- [Admin 产品决策](../../decisions.md)：D-10、D-25、D-26（D-17、D-18 里与空间有关的部分由 D-25 取代）
- [ADMIN-EPIC-007](../../epics/ADMIN-EPIC-007.md)
- 前置：[ADMIN-US-227 同步工作台内核、三端同名绑定与顶栏同步组](ADMIN-US-227-sync-workbench-kernel-bindings-header.md)
- 前置：[ADMIN-US-202 团队邀请、成员与工作区选择](ADMIN-US-202-team-membership-workspace.md)
- 前置：[ADMIN-US-222 本机库按账号隔离：工作台库与团队库按身份命名并绑定](ADMIN-US-222-identity-bound-local-databases.md)
- 前置：[ADMIN-US-226 阶段 0 技术验证与平台缺口立项](ADMIN-US-226-tech-validation-platform-gap-stories.md)（V1、V3）
- 承接其旧验收：[ADMIN-US-204 本地数据上下文隔离与显式导入](ADMIN-US-204-local-context-explicit-import.md)（AC#5）、[ADMIN-US-206 草稿云同步、跨设备续作与离线恢复](ADMIN-US-206-draft-sync-offline-recovery.md)（AC#7）
- 相关：[ADMIN-US-223 全局会话改用平台 Supabase 会话层](ADMIN-US-223-platform-supabase-session.md)、[ADMIN-US-224 团队库接入标准 Supabase 适配器](ADMIN-US-224-team-database-standard-grants.md)（授权快照）
- 在本故事之上：[ADMIN-US-238 工作台的实体页](ADMIN-US-238-team-space-entity-pages.md)、[ADMIN-US-239 首次载入、离线浏览与从本机数据导入](ADMIN-US-239-first-load-offline-import-local.md)、[ADMIN-US-240 首次使用引导与空态](ADMIN-US-240-first-use-guidance-empty-states.md)（「还不是成员」页的说明）、[ADMIN-US-249 工作分支与分支芯片](ADMIN-US-249-working-branch-and-branch-chip.md)、[ADMIN-US-242 按角色显隐](ADMIN-US-242-role-based-visibility.md)、[ADMIN-US-245 邀请：按角色、落地卡片一键加入](ADMIN-US-245-role-based-invite-landing-card.md)、[ADMIN-US-267 本机工作台库下线](ADMIN-US-267-migrate-local-data-into-personal-space.md)（本机数据子树的去留）、[ADMIN-US-268 工作台的导出与云端重建](ADMIN-US-268-backup-restore-cloud-reconcile.md)
- 边界相邻：[ADMIN-US-230 显式拉取](ADMIN-US-230-explicit-pull-visible.md)（↓N）、[ADMIN-US-225 三端全栈验收基座](ADMIN-US-225-fullstack-acceptance-base-evidence-continuity.md)（种子改为一个工作台）、[ADMIN-US-228 术语一次切换与协作用例迁移](ADMIN-US-228-terminology-switch-e2e-migration.md)、[ADMIN-US-233 权限变化的即时反馈](ADMIN-US-233-permission-change-feedback.md)（无权访问页）、[ADMIN-US-234 只在此设备的内容](ADMIN-US-234-device-only-content-protection.md)（`removed`）、[ADMIN-US-250 本机一致性保护](ADMIN-US-250-local-consistency-multi-tab-undo-boundary.md)、[ADMIN-US-252 离线开工](ADMIN-US-252-offline-start.md)、[ADMIN-US-265 变更请求收件箱、通知与在线成员进入外壳](ADMIN-US-265-review-inbox-notifications-presence-in-shell.md)、[ADMIN-US-272 退出工作台与接任](ADMIN-US-272-leave-space-succession.md)
- D-25 不交付：[ADMIN-US-244 自助创建团队空间](../../archive/collaboration/ADMIN-US-244-self-serve-team-space-lifecycle.md)、[ADMIN-US-266 个人空间](../../archive/collaboration/ADMIN-US-266-personal-space.md)、[ADMIN-US-271 空间改名、归档与恢复](../../archive/collaboration/ADMIN-US-271-space-rename-archive-restore.md)
- D-38 撤回：[ADMIN-US-260 工作树](../../archive/collaboration/ADMIN-US-260-worktree-parallel-editing-management.md)
- 平台能力：[US-035 每个身份一个本地库：打开时核对身份，换账号不混数据](../../../../requirements/stories/core/US-035-identity-bound-local-database.md)
- 平台能力：[US-237 Supabase 会话层：一个客户端负责登录、会话恢复、离线身份与按身份换库，应用不再各写一套](../../../../requirements/stories/adapter/US-237-supabase-session-layer.md)
- 平台缺口相关：[根 US-240](../../../../requirements/stories/framework/US-240-swap-rx-instance-on-identity-change.md)（V1 的证据登记在这里）
