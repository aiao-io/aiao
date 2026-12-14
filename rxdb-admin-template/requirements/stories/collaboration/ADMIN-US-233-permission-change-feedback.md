---
id: ADMIN-US-233
title: 权限变化的即时反馈
status: Done
priority: Medium
epic: ADMIN-EPIC-006
created: 2026-11-29
updated: 2026-12-06
tags: [admin, permission, role, realtime, needs-attention, collaboration]
dependsOn: [ADMIN-US-231, ADMIN-US-232, ADMIN-US-234, ADMIN-US-235, ADMIN-US-241, ADMIN-US-242, ADMIN-US-226]
capabilities: [rxdb:US-029, rxdb:US-039]
---

# 用户故事：权限变化的即时反馈

## 作为/我想要/以便

**作为** 角色被管理员调整、或被移出工作台的成员
**我想要** 不刷新页面就知道我的角色变成了什么、哪些入口因此不能用、还没推送的修改怎么办
**以便** 不会对着突然消失的按钮或突然跳走的页面不知所措，也不会以为修改丢了

## 背景

- **D-25、D-26 改写（2026-12-01）**：[D-25](../../decisions.md#d-25废除空间统一进共享工作台取消直接推送以压缩合并进入主干) 废除空间，一个部署只有一个共享工作台。失去查看权（被移出、被停用）后不再回到另一个空间或空间列表：工作台的本机副本锁定，界面显示无权访问页，写明此设备保留的未推送项数与两条出路，账号保持登录（[C12](../../collaboration-contract.md#c12统一工作台主干写入与压缩合并)「一个工作台」）；刷新之后同样落在这一页（[ADMIN-US-237](ADMIN-US-237-space-switcher-routes-restore.md) 的工作台守卫：读不到工作台、此设备留有锁定的副本即 `no-access`）。直接推送取消，「直接推送空间里失去合并权后，主干位置上的修改转成命名分支」一条删去，失去合并权按 AC#2 的一般角色变化处理。「只锁该空间、其他空间不受影响」随空间取消，不受影响的改为本机数据。同步中心改为「我的修改」页，顶栏的推送按钮并进同步按钮（[D-26](../../decisions.md#d-26外壳减负顶栏只留全局入口分支进底部状态栏推送与拉取合成一个按钮修改独立成页)）。处置见[改动清单](../../plans/unified-workbench-tasks.md)。AC#1、AC#4 原位改写，AC#2、AC#5～AC#8 只改称呼。
- 交付阶段：阶段 3，顺序与出口见[计划](../../plans/sync-workbench-redesign-tasks.md#分阶段交付)；归属 [ADMIN-EPIC-006](../../epics/ADMIN-EPIC-006.md)。与 [ADMIN-US-241](ADMIN-US-241-role-presets-member-management.md)（管理员一侧改角色）、[ADMIN-US-242](ADMIN-US-242-role-based-visibility.md)（功能权限表）同阶段：241 管「怎么改」，242 管「每个角色看到什么」，本故事管「被改的人当下看到什么」。
- 现状（降权）：管理员保存成员权限即 `member` 命令（协作包 `rxdb-admin-template/packages/collaboration/src/` 下的 `server/membership.ts`，本节其余路径同此前缀），同一事务经私有频道广播 `changed`（类别含 `members`）。被改成员的页面在 `client/controller.ts` 的 `applySignals()` 里重读团队页与授权快照（`refreshGrants()` → 平台 `rxdb.grants.refresh()`），三端 EntityList 随 `rxdb.grants.snapshot$` 收起写入口；紧接着 `assertDraftAccess()` 抛 `forbidden`，`failure()` 调 `lockTeam()`：关团队库、离开频道、回到团队列表，只留一行会被下一条提示覆盖的「任务编辑权限已撤销」。已保存未推送的修改留在被锁的库里，没有清单，没有导出。
- 现状（移出）：成员失去查看权或被停用时，服务端另发 `revoked`（`server/signal.ts` 的 `broadcastOf()`）。`onRevoked()` 同样走 `lockTeam()`，提示「你已不是这个团队的成员，团队草稿已锁定」，账号保持登录（D-10 第 3 条）。`lockTeam()` 经 `TeamTasks.logout()` 调 `TaskLedger.lock(userId)`，把该账号账本里的全部条目标为锁定（`task-ledger.ts` 的 `lock()`），即该账号在此设备所有团队的本机记录，比 D-10 第 3 条的「只锁该团队」宽：被一个团队撤权后，其他团队的本机草稿也要联网重新验证才能解锁，离线时打不开。部署里只有一个工作台之后，按账号锁定与按工作台锁定的范围相同。
- 现状（通知与补齐）：角色变化不产生站内通知。`server/discussion.ts` 的 `notify()` 只给变更请求的订阅者与被提及者写通知，通知表的 `pr_id` 非空（迁移 `202611170002_workspace_tables.sql`）。广播不保证送达，漏收靠修订号跳号与重连后的 `catchUp()` 整页重读；授权快照每个标签页各一份、互不推送（平台 `packages/rxdb/src/grants/grants.ts`）。
- 为什么要变：D-16 之后所有成员（含只读成员）常驻一条工作分支，降权不该把人踢出工作台。D-18 修订了 D-10 第 3 条：降权留在工作台，只有失去查看权才锁定；D-25 把失去查看权之后的去向改为无权访问页（C12）。计划的待办入口分工与契约 C07 规定：权限变化影响本机未推送内容时只进「需要处理」，否则只进通知。规则见[决策 D-14～D-24](../../decisions.md#d-14单一数据通道)中的 D-15、D-16、D-18 与[共享契约的下一版规则](../../collaboration-contract.md#下一版规则)。
- 与旧验收的关系：ADMIN-US-224 AC#2 的后半句「随后任务按现有规则锁定」与 ADMIN-US-203 AC#6 的「客户端收到拒绝后锁定相应上下文」，在本故事交付后只对失去查看权（被移出、被停用）成立；降权但仍有查看权时改为本故事 AC#1。[ADMIN-US-206](ADMIN-US-206-draft-sync-offline-recovery.md) AC#5（同步中会话过期、撤权或服务端拒绝时暂停云端、保留修改）里撤权的一半由本故事接替：失去查看权时按 AC#4 锁定工作台的副本、保留未推送修改、显示无权访问页；降权但仍有查看权时按 AC#1 留在工作台、推送停用、修改保留，不再锁定；推送途中因降权被服务端拒绝按 AC#6。会话过期与服务端拒绝的一半由 [ADMIN-US-232](ADMIN-US-232-needs-attention-divergence-uncertain-session.md) AC#6 接替。这一行的操作「尝试自动重试」按契约 C01 修订第 ⑤ 项改为联网后只自动查询回执、不自动重发，「暂停云端、保留原用户的修改、自然过期与显式锁定分别按 C01 处理」继续成立，所以 ADMIN-US-206 AC#5 只被接替一部分：ADMIN-US-269 的对照表记为保留，去向列写明撤权的一半由本故事 AC#4、会话过期与服务端拒绝的一半由 232 AC#6 接替。ADMIN-US-201 AC#7 的撤权情形只验收「账号保持登录」，本故事 AC#4 同样断言这一点；部署里只有一个工作台，「只锁该空间、其他空间不受影响」不再适用，不受影响的改为本机数据。旧故事保持 Done 留档，本故事交付时在 ADMIN-US-224 AC#2、ADMIN-US-203 AC#6、ADMIN-US-206 AC#5 旁注明接替关系。本故事交付前（阶段 1～2）降权与撤权仍走现有的 `lockTeam()`：离开工作台并锁定该账号在此设备的本机记录；ADMIN-US-232 不改这一半，无权访问页与降权留在工作台由本故事交付（技术笔记「`client/controller.ts` 要改的三处」）。

## 范围边界

### In Scope

- 降权但仍有查看权：留在工作台与当前分支；写入口与推送不刷新即停用，并用文字写明原因
- 失去编辑权且此设备有未推送修改：「需要处理」出现一条，写明新角色、调整人、保留的项数与下一步，可导出修改清单、可放弃修改；这次变更不进通知
- 其余角色变化（升权、没有未推送修改、新角色仍可推送）：一条站内通知，菜单、路由、外壳与页面入口按新角色重算
- 恢复编辑权后条目自动消除，修改仍在、可推送
- 被移出工作台（失去查看权）：锁定工作台的本机副本，显示无权访问页，写明此设备保留的未推送项数与两条出路，账号保持登录；重新加入后解锁
- 离线、漏收广播、多标签页下结果相同
- 服务端：通知表增加类别与详情两列、变更请求列放开为可空（一条迁移）；`member` 命令为被调整且仍有查看权的成员写一条角色变更通知

### Out of Scope

- 申诉或申请权限的流程：不在本轮
- 管理员改角色的界面与约束（[ADMIN-US-241](ADMIN-US-241-role-presets-member-management.md)）
- 功能权限表与各角色的菜单、路由、入口口径（[ADMIN-US-242](ADMIN-US-242-role-based-visibility.md)）；本故事只验收它们在角色变化时不刷新即重算
- 修改清单的文件格式与导出实现、已锁定副本的移除（[ADMIN-US-234](ADMIN-US-234-device-only-content-protection.md)）；本故事只在条目上挂导出入口
- 放弃修改的确认框与「我的修改」页（[ADMIN-US-231](ADMIN-US-231-sync-center.md)）、在云端已确认的头处另起本机分支并改指本机记录的那段逻辑（[ADMIN-US-232](ADMIN-US-232-needs-attention-divergence-uncertain-session.md)）；本故事在条目上组合它们，见技术笔记
- 通知铃铛（[ADMIN-US-265](ADMIN-US-265-review-inbox-notifications-presence-in-shell.md)）；其余通知类别由产生它的故事在本故事的类别列上登记（如主干保护变更 [ADMIN-US-243](ADMIN-US-243-space-settings-protection-stages.md)、成员退出 [ADMIN-US-272](ADMIN-US-272-leave-space-succession.md)、被请求审核 [ADMIN-US-262](ADMIN-US-262-one-step-submit-request-merge.md)）
- 主干保护级别变化带来的入口变化（[ADMIN-US-243](ADMIN-US-243-space-settings-protection-stages.md)）
- 主动退出工作台（入口在账号菜单，标识 `workbench-leave`）后的无权访问页（[ADMIN-US-272](ADMIN-US-272-leave-space-succession.md) 复用本故事的页面并加「已退出」的写法）
- 给已被移出的成员发站内通知或邮件：失去查看权后读不到工作台的任何内容，不在本轮
- D-25 取消：被移出后回到另一个空间或空间列表；直接推送空间里失去合并权后，主干位置上的修改转成命名分支（[ADMIN-US-261](../../archive/collaboration/ADMIN-US-261-direct-push-to-main.md) 不交付，保存第一条修改一律得到分支，失去合并权按 AC#2 处理）；空间归档时的条目（[ADMIN-US-271](../../archive/collaboration/ADMIN-US-271-space-rename-archive-restore.md) 不交付）
- 远程抹除已缓存在设备上的数据：契约 C01 不承诺，不在本轮
- 已锁定副本里的修改清单导出：锁定期间不展示内容（C01），不在本轮

### 前置的平台能力

- 已有并直接使用：授权快照 `rxdb.grants.snapshot` / `snapshot$` / `refresh()`，随库落盘、离线沿用（[US-029](../../../../requirements/stories/core/US-029-rbac-owner-role-permission.md)、[US-039](../../../../requirements/stories/core/US-039-instance-access-scope.md)）；没有 `edit` 时本地写入以 `PermissionDeniedError` 拒绝；三端 EntityList 随 `snapshot$` 显隐。
- 平台没有的：撤权广播与成员管理（平台 US-239 仍是 Backlog），继续用产品私有频道的 `changed` / `revoked`。本故事不依赖平台新能力。
- 需在 [ADMIN-US-226](ADMIN-US-226-tech-validation-platform-gap-stories.md) 验证（随 V1 的补充观测）：授权快照变化时三端 EntityList 对已打开的编辑对话框是保留、到保存时由本地 `PermissionDeniedError` 拒绝，还是直接关闭。若会关闭并丢弃输入，AC#10 依赖平台缺口「EntityList 外部只读入参、撤销开关与行装饰位」，平台交付前这条 AC 标 ⚠️，不自写替代表单；其余 AC 不受影响。

## 验收标准

| #   | 前置条件                                                                                                                 | 操作                                                                                                     | 预期结果                                                                                                                                                                                                                                                                                                                                                                                                                         | 状态 |
| --- | ------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 我是编辑者，在线；在工作台的分支上有 3 项未推送修改                                                                      | 管理员把我改为只读成员；我不刷新，查看实体页、同步按钮与「我的修改」页                                   | 我仍在工作台的同一条分支上，3 项修改照常显示。新增、编辑、删除入口消失；推送保留但停用，实体页的只读说明与推送的停用原因（读屏可读）都写明我现在是只读成员。需要处理出现一条，写明调整人、新角色、3 项未推送修改仍保留在此设备，以及恢复编辑权后即可推送，动作为导出修改清单与放弃修改；通知列表与未读数不含这次变更                                                                                                             | ✅   |
| 2   | 主干保护为需要审核；分两个场景，我都是合并者、在线：我没有未推送修改；我在一条分支上有 2 项未推送修改                    | 前一场景管理员把我改为审核者，再改回合并者；后一场景管理员把我改为编辑者；我每次都不刷新观察             | 每次调整后侧栏菜单、路由、外壳与页面入口都按新角色重算，口径与 ADMIN-US-242 的功能权限表一致；每次只收到一条通知，写明调整人、原角色与新角色；需要处理不出现条目。后一场景里 2 项修改不受影响、仍可推送                                                                                                                                                                                                                          | ✅   |
| 3   | 存在 AC#1 的需要处理条目；同一账号的另一台设备上没有未推送修改，那条降权通知在那台设备上照常显示、未读                   | 分两个场景：管理员把我改回编辑者；我在条目上点「放弃修改」并确认                                         | 改回编辑者：不刷新，写入口与推送恢复，条目自动消失，3 项修改仍在且可推送，另收到一条通知。放弃修改：确认框列出将丢失的 3 项，确认后条目消失、↑N 归零，角色仍是只读成员。两个场景里条目消失后，另一台设备上那条降权通知都随之显示已读（已读是账号级的，C07）                                                                                                                                                                      | ✅   |
| 4   | 我在工作台的页面上；工作台里有 2 项未推送修改，一张表单里有未保存输入                                                    | 管理员把我移出工作台；我不刷新观察，再打开账号菜单与「此设备上的数据」；之后刷新页面                     | 页面离开工作台的内容，显示无权访问页：写明我已不是工作台的成员、此设备保留并锁定了 2 项未推送修改，并写明表单里未保存的输入没有保留；给出两条出路：重新被邀请加入后这些修改解锁可继续，不再需要时到「此设备上的数据」移除这份副本（带入口）。账号保持登录，账号菜单照常可用，本机数据不受影响；不回到空间列表，也没有空间切换器。「此设备上的数据」里工作台的副本标为已锁定并显示 2 项。刷新后仍是这张无权访问页，保留的项数不变 | ✅   |
| 5   | AC#4 之后，工作台的本机副本处于锁定；被移出期间原分支没有被移交给别人                                                    | 管理员重新邀请我，我从邀请链接加入后进入工作台                                                           | 联网核对成员关系后副本解锁，2 项未推送修改仍在原分支上；新角色有编辑权时可以推送，没有时按 AC#1 进入需要处理                                                                                                                                                                                                                                                                                                                     | ✅   |
| 6   | 分两个场景：我离线；实时连接已中断而页面仍在线。期间管理员把我改为只读成员，我又保存了 2 项修改（连同之前共 5 项未推送） | 前一场景联网或回到前台；后一场景直接点推送并确认                                                         | 前一场景：不需任何点击，结果与 AC#1 相同，条目写明 5 项。后一场景：推送被服务端拒绝，页面不跳走、工作台不被锁定，随即出现同样的结果；这次存成、未被接受的版本里的 5 项照常计入条目，在条目上放弃修改后 ↑N 归零。两种情形都不自动推送、不自动丢弃任何一项。期间被移出的，结果与 AC#4 相同                                                                                                                                         | ✅   |
| 7   | 同一账号开着三个标签页：两个在工作台，一个在本机数据；工作台有未推送修改                                                 | 管理员把我改为只读成员                                                                                   | 工作台的两个标签页都不刷新即停用写入口与推送；需要处理只有一条，两个标签页显示的是同一条，在其中一个放弃修改后另一个随之消失；本机数据的标签页没有任何变化                                                                                                                                                                                                                                                                       | ✅   |
| 8   | 我已被改为只读成员；另一场景里我已被移出工作台                                                                           | 绕过界面，用我的有效会话直接发推送、合并与改角色命令；被移出后再用同一会话直接读工作台的记录、版本与通知 | 三条命令逐一被服务端拒绝，分支、主干与成员数据无变化；被移出后读到的记录与通知为空，也取不到任何版本                                                                                                                                                                                                                                                                                                                             | ✅   |
| 9   | 三端（Angular / React / Vue）；ADMIN-US-225 预置的角色账号                                                               | 运行同一份降权、恢复、移出与重新加入用例                                                                 | 结果、文案与 testid 一致                                                                                                                                                                                                                                                                                                                                                                                                         | ✅   |
| 10  | 同 AC#1，另有一张表单里有未保存的输入                                                                                    | 管理员把我改为只读成员；我不刷新，在那张表单里复制输入，再点保存                                         | 表单不被关闭，输入保留、可复制；保存被拒并说明原因，输入仍在                                                                                                                                                                                                                                                                                                                                                                     | ✅   |
| 11  | 我已被改为只读成员；当前分支仅在此设备，有 2 项未推送修改；主干有 1 个新版本，与这 2 项没有同字段冲突                    | 点拉取                                                                                                   | 主干照常落地；当前分支不自动带入，2 项修改原样留在原分支上，↑2 不变；顶栏分支芯片常驻显示落后 1（D-35：菜单是纯列表、不再写这句说明），没有「更新分支」入口；不出现写入被拒的错误                                                                                                                                                                                                                                                | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：浏览器层是 `rxdb-admin-template/packages/collaboration/e2e/shell/permission-change.spec.ts` 的 14 条用例，按 D-30 只在 React 上验收，`react` 项目全部通过（该文件不带 `@bilingual`）。复验：`gh workflow run "Admin React e2e" -f specs="e2e/shell/permission-change.spec.ts"`，或本机 `pnpm nx run rxdb-admin-template-fullstack-e2e:e2e:react -- e2e/shell/permission-change.spec.ts`。单测：`packages/collaboration` 下 `npx vitest run src/client/access-change.spec.ts src/client/task-ledger.spec.ts src/client/notifications-view.spec.ts src/client/sync-workbench.spec.ts src/client/controller.spec.ts src/server/engine.spec.ts`（`branch-context.spec.ts` 随 D-35 删除）。

- AC#1 ✅：「编辑者被改为只读成员：不刷新仍在同一条分支、3 项修改照常显示；新增、编辑、删除入口消失……（AC#1）」：降权前后对照新增按钮、行上的删除与详情的编辑方式（降权后只以查看方式打开、没有保存），实体页的只读说明（`role="status"`）写明只读成员，推送停用原因、需要处理条目的调整人、新角色、3 项与两条出路，通知不含这次变更。
- AC#2 ✅：「合并者、没有未推送修改：管理员把我改为审核者、再改回合并者……」与「合并者在一条分支上有 2 项未推送修改：管理员把我改为编辑者……」：每次调整前后都按功能权限表（`src/space-features.ts` 的 `spaceFeatureState`）核对账号菜单里的角色、「设置」组四项、分支菜单的新建分支、变更请求页的批准、退回修改与合并、新增入口，再直达 `/protection` 核对无权访问页；每次一条写明调整人、原角色与新角色的通知，没有需要处理条目；后一场景 2 项仍可推送。
- AC#3 ✅：「管理员把我改回编辑者：……（AC#3）」与「条目上点「放弃修改」：……另一台设备上那条降权通知随之显示已读（AC#3）」：两个场景都核对另一台设备上的降权通知由未读变为已读。
- AC#4 ✅：「被移出工作台（页面上 2 项未推送修改、一张表单有未保存输入）：……」：无权访问页写明已不是工作台的成员、保留并锁定 2 项、未保存的输入没有保留，两条出路与「此设备上的数据」入口；没有空间切换器与空间列表，账号菜单照常；「此设备上的数据」里副本已锁定、2 项；刷新后不变。
- AC#5、AC#7、AC#8、AC#10 ✅：见对应用例「被移出后重新被邀请……（AC#5）」「同一账号三个标签页……」「降为只读后绕过界面……」「表单里有未保存的输入时被改为只读成员……（AC#10）」。
- AC#6 ✅：「离线期间被改为只读成员、又离线保存了 2 项（共 5 项）：……（AC#6）」恢复联网后不点击即得到与 AC#1 相同的结果、条目写明 5 项、联网后没有自动推送；「实时连接中断期间被改为只读成员、又保存了 2 项（共 5 项）：……」推送被服务端拒绝、页面不跳走、不锁定，随即出现同样的条目，放弃修改后 ↑N 归零；「离线期间被移出工作台（页面上 3 项未推送修改）：……（AC#6）」得到与 AC#4 相同的结果，刷新后不变。实时连接中断（页面仍在线）期间被移出没有单独的用例：测试助手只能重放旧的工作区行来模拟断连，会掩盖锁定判定，离线被移出的用例覆盖「期间被移出」这一句。
- AC#9 ✅：按 D-30 只在 React 上验收：同一份降权、恢复、移出与重新加入用例在 `react` 项目全部通过；原记录里 Vue 上 AC#6 的失败不再作为放行条件，登记进 future-requirements 的三端补验。
- AC#11 ✅：「被改为只读成员、当前分支仅在此设备有 2 项未推送修改；主干有 1 个新版本（另一条记录）：……」：主干照常落地，当前分支不自动带入、↑2 不变，分支芯片显示落后 1，分支菜单里没有说明（D-35）、没有「更新分支」入口，没有写入被拒的错误。AC 正文按 D-28、D-35 的落点改写为「顶栏分支芯片常驻显示落后 1」（原文写列表顶部常驻）。

## 交付阶段

1. 步骤一，客户端：降权留在工作台与当前分支、需要处理条目与它的两条出路、恢复编辑权后条目消失、移出后锁定工作台的副本与无权访问页、重新加入后解锁、离线与多标签页。服务端不改，AC#8 的拒绝是现有行为，补用例。对应 AC#1、AC#3～AC#8、AC#10、AC#11（AC#1 条目里的调整人、AC#3 里「另收到一条通知」除外）。AC#10 取决于 ADMIN-US-226 对已打开表单的观测，见上文「前置的平台能力」。
2. 步骤二，角色变更通知：通知类别列的迁移、`member` 命令写通知、通知的渲染与「同一事件只进一个入口」的扣除，条目从通知里取到调整人。对应 AC#2、AC#1 条目里的调整人与 AC#3 的通知部分。这条迁移是阶段 3 里 ADMIN-US-243、ADMIN-US-245、ADMIN-US-272 写各自通知的前提，排在它们之前合入。

两步可以分开合入，AC#9 的三端用例随每一步补齐；全部 AC 通过后故事才标 Done。

## 技术笔记

未带前缀的路径相对协作包源码 `rxdb-admin-template/packages/collaboration/src/`；以 `packages/`、`apps/`、`rxdb-admin-template/` 开头的是仓库根路径。

- **条目是派生状态，不是事件**。「是否影响本机未推送内容」只有设备自己知道，所以判定在设备上做：工作台的授权快照里没有 `edit`，且本机记录里有未推送修改（含上次未完成上传的版本，口径同 ADMIN-US-229 的 ↑N）时，条目存在；两个条件任一不成立，条目消失。至多一条，多个标签页各自算出的是同一条，不需要去重；项数每次读本机记录。没有编辑权的成员本地写入被平台拒绝，产生不了新的未推送修改，所以这个状态只会在失去编辑权之后出现。
- **失去编辑权后的拉取与修复**。按变更重放（ADMIN-US-230 的自动带入、ADMIN-US-235 的搬迁、ADMIN-US-236 的放回）都经实体写入口（`team-database.ts` 的 `writeChanges()`；原先的 `writeRecords()` 随 D-28 删去），没有 `edit` 时同样被平台拒绝。所以失去编辑权后拉取不自动带入：主干照常落地，修改原样留在原分支，按 C07「拉取的落地」第三行常驻提示（AC#11）；重新载入本机副本时修改放不回，按 ADMIN-US-236 停在导出一步。不经实体写入口的本机动作不受影响：放弃修改（平台 `discard()` 的投影重写与另起分支）照常可做。
- **失去合并权**。保存第一条修改一律得到分支（C12），没有主干位置上的修改，失去合并权只少了合并相关的入口，按 AC#2 的一般角色变化处理；无需审核时「合并到主干」随之换成「请求合并」（ADMIN-US-262）。AC#2 在主干保护为需要审核的工作台上验收，用例里各角色的入口集合因此是确定的。
- **条目的形状与呈现**。条目存储与最小形状（`id`、`kind`、`branchId`、`createdAt`、原因、出路）由 ADMIN-US-227 的内核持有，ADMIN-US-232 在同一个 `client/attention.ts` 里扩展动作、技术详情与可空的对应事件字段 `relatesTo`；本故事经 232 的派生来源接口登记一个来源，不落盘，各标签页各自算出。`kind` 为 `permission`，`branchId` 为空（条目按工作台、可能跨几条分支，不拦任何命令；推送本来就按 `no-edit` 停用）；原因词条带调整人、新角色名、项数与「恢复编辑权后即可推送」，项数分布在几条分支上时写明分支名；动作为 `export`（打开 ADMIN-US-234 的导出）与 `discard`（打开 ADMIN-US-231 的放弃确认框）。卡片由 ADMIN-US-232 的数据驱动部件渲染，本故事不另画卡片。
- **条目上的调整人**。授权快照里没有「谁改的」，调整人取同一事件的角色变更通知（步骤二写入，`details` 带操作者）：条目的 `relatesTo` 指向本设备读到的、工作台里最新一条「变更后没有编辑权」的角色变更通知的标识，读到后在原因里补上调整人。还没读到这条通知时（步骤二合入之前，或刚联网、通知尚未补齐）原因里不写调整人，其余内容与动作不变。
- **条目上的「放弃修改」**放弃当前分支的全部未推送修改，包括已存成、云端未确认的版本：AC#6 后一场景推送被服务端拒绝后，那 5 项就在一个没被接受的本机版本里，ADMIN-US-231 的「放弃修改」只调平台 `discard()`、退不掉已存成的版本。做法与 ADMIN-US-232「放弃本机修改并跟上」里另起分支的那段相同：在本机记录的云端已确认头（`TaskEntry.remoteHead`）处 `createBranchFromCommit()` 另起本机分支、切过去、本机记录改指，原分支不再被引用，按 ADMIN-US-232 的同一做法删掉（平台拒绝删除时只在本机记录里标为已放弃）；从未推送过的分支以本机主干头另起，名称按 ADMIN-US-249 的修改清零规则处理。不需要下载云端版本，离线可做；整个动作在 ADMIN-US-250 的独占段内。确认框的项数取 ↑N。其他分支上的未推送修改不受影响，条目保留并改写剩余项数与分支名；要放弃它们，先切到那条分支再点一次。
- **随快照变化重算**。`client/team-database.ts` 的 `TeamDatabase` 今天在接口上只有同步判定 `permits()` 与 `refreshGrants()`（实例本身经 `rxdb` 字段交出）；授权快照的状态与变化订阅（平台 `rxdb.grants.snapshot$`，只在内容变化时发出）由 ADMIN-US-227 补进接口，本故事只订阅它，内核收到后重算入口与条目。快照落在团队库里、离线沿用：离线期间发生的降权，在联网后第一次 `refresh()` 换进新快照时得出，和在线走同一段代码（AC#6）。
- **每个标签页各自重读**。`RxDBGrants` 的快照是实例级的，一个标签页刷新不会推到别的标签页。每个标签页靠自己频道上的 `changed`（类别含 `members`）重读；漏收时靠修订号跳号与重连后的 `catchUp()`；内核另在页面回到前台时重读一次。条目是派生的，各标签页重读后自然一致，不靠标签页之间互相通知。
- **`client/controller.ts` 要改的三处**：
  1. `applySignals()` 与 `refresh()` 末尾的 `assertDraftAccess()`：今天没有 `edit` 就抛 `forbidden` 并锁团队。改为不抛：留在工作台，按新快照重算入口与条目。它的另一半判定「分支已不属于本人」（移交之后）不在本故事，归 [ADMIN-US-254](ADMIN-US-254-team-branches-transfer.md)。
  2. `failure()`：今天任何命令返回 `forbidden` 或 `locked` 都调 `lockTeam()`。改为先重读授权快照：仍有 `read` 就留在工作台并按新角色重算，只有读不到成员关系（收到 `revoked`，或 `admin_workspaces` 里已读不到工作台）才锁定。推送途中被降权属于前一种，结果是 AC#1 的条目，不是「结果不确定」。ADMIN-US-232 在阶段 2 不改这一处。
  3. `onRevoked()` 与 `lockTeam()`：锁定工作台的本机副本并关库，置 ADMIN-US-237 工作台级记录里的锁定标记，由工作台守卫显示无权访问页，不再回到团队列表。`lockTeam()` 今天经 `TeamTasks.logout()` 调 `TaskLedger.lock(userId)` 锁该账号的全部记录；部署里只有一个工作台，范围相同，改用工作台级的锁定标记是为了让守卫在刷新后同样落到无权访问页（ADMIN-US-237 的判定：读不到工作台、此设备留有锁定的副本即 `no-access`）。本机数据的库不受影响。
- **写入口的说明由产品给**。三端 EntityList 已随 `snapshot$` 收起入口，但平台的 `deriveWriteBlockedReason()`（`packages/rxdb-model/src/entity-capabilities.ts`）只报「只读实例」与「还没取到授权」两种原因，没有「权限不足」。「你现在是只读成员」由工作台实体页的只读说明（ADMIN-US-238 AC#3，ADMIN-US-249 的上下文条在没有编辑权时不重复这句）与停用原因表的 `no-edit`（ADMIN-US-227，同步按钮与「我的修改」页底部的推送共用）给出，不改平台组件。本故事要保证的是这两处随快照变化不刷新即出现与消失。ADMIN-US-227 AC#4 里「没有编辑权」在分支打开期间被降权的浏览器证据由本故事 AC#1 补齐。
- **服务端：不新增命令，新增通知的类别列与一种通知**。新迁移：`admin_private.notifications.pr_id` 放开非空，增加 `kind`（文本，缺省为现有的变更请求类）与 `details`（JSON），`public.admin_notifications` 带出新列；迁移幂等，并登记到 `rxdb-admin-template/deploy/migrations.json`。`kind` 的取值登记在协作包 `model.ts` 的通知类别清单里，库里不加枚举约束，后续故事新增类别不再改表；类别谁产生谁登记（ADMIN-US-243、245、248、254、262、263、272），ADMIN-US-265 只负责铃铛与筛选，不新增类别。本故事登记「角色变更」：`server/membership.ts` 的 `member` 命令在权限集合或启用状态确有变化、且该成员变更后仍有 `read` 时，给他写一条，`details` 带操作者与变更前后的权限集合（变更前的集合由 ADMIN-US-241 加进 `member` 命令的结果，审计与本通知读同一份），不含业务内容。失去 `read` 的成员不写（读取投影 `admin_notifications` 以 `can_read` 为条件，写了也读不到）。操作者调整自己的权限时不写。专用角色对通知表已有表级 SELECT / INSERT / UPDATE（`202611180001_service_role.sql`），不用补授权。`server/state-changes.ts` 与 `server/signal.ts` 按通知行推导 `notices` 类别与 `noticeUserIds`，广播不用改。
- **同一事件只进一个入口**。通知是账号级事实，每次角色变更都写。某台设备上条目存在期间，内核把「变更后没有编辑权」的未读角色变更通知从本设备的通知列表与未读数里扣除；条目消失时用现有的 `read_notice` 命令把它们标为已读。条目在离线时消失的（例如离线放弃修改），待标已读的通知标识先记进本机记录，联网后补发，补发之前继续扣除，不会让已处理的通知以未读重新出现。已读是账号级的：其他设备上的这条通知随之显示已读，与现有 `read_notice` 的语义一致（C07）。恢复编辑权的那条通知（变更后有编辑权）不在扣除之列，所以 AC#3 里它照常出现。没有条目的设备照常显示全部通知。扣除机制沿用 ADMIN-US-235 在阶段 2 落进内核的那一个：内核按条目类型取匹配规则，235 交付机制与 `merged` 的规则（按 `relatesTo` 对应的变更请求）；本故事给 `permission` 登记一条规则，按通知类别 `role` 与 `details` 里变更后的权限集合匹配，不只匹配 `relatesTo` 指向的那一条（连续两次降权会有两条通知，都被这一个条目覆盖）。
- **角色名**由 ADMIN-US-227 新增的 `roles.ts` 的 `roleOf()` 从权限集合映射；不等于任何预设时显示「自定义」并列出六项权限。通知与条目里只出现调整人、角色名与项数，不出现记录内容。
- **AC#8 的读取负例**：读取投影（`admin_notifications` 等视图）以 `admin_private.can_read()` 为条件，被移出后返回空行；版本下发函数 `admin_commit_exchange()` 对不可读的调用者返回 NULL，客户端读取（`reader.ts` 的 `exchange()`）据此报 `forbidden`。两者都是现有行为，本故事只补用例。
- **被移出后的无权访问页**：ADMIN-US-237 的工作台守卫在读不到工作台、此设备留有该身份锁定的副本时显示 `space-unavailable` 的 `no-access`，本故事给这一页补上说明 `space-left-notice`：写明已不是工作台的成员（被移出或被停用；ADMIN-US-272 的主动退出写已退出）、此设备保留并锁定的未推送项数（读本机记录，服务端此时已读不到）、当时表单里未保存的输入没有保留（只在不刷新的那一次写），以及两条出路：重新被邀请加入（从邀请链接，ADMIN-US-245）后解锁、到「此设备上的数据」（ADMIN-US-234）移除这份副本。账号保持登录，账号菜单照常可用，本机数据不受影响；页面不展示工作台的内容，也不需要工作台名。不再回到另一个空间或空间列表（D-25）。重新加入后的解锁沿用 C01：联网确认身份与成员关系后才解锁，不借其他标签页的内存。被移出期间管理员已把原分支移交给别人时（C09，[ADMIN-US-254](ADMIN-US-254-team-branches-transfer.md) 交付后），解锁后修改仍在，这条分支按 254 的「分支已移交」条目处理（另存为新分支或放弃修改），用例随 254 补；AC#5 只验原分支仍属于我的情形。
- **三端对称**：判定、条目、通知扣除都在 ADMIN-US-227 的内核里；条目由 ADMIN-US-232 的卡片渲染，无权访问页上的说明是协作包的一份原生 DOM；三端只接内核的「工作台被锁定」事件，交给工作台守卫重新判定并显示无权访问页（各端用自己的路由），事件名与载荷进对称性测试。文案进 `messages.ts` 的词条目录。
- **testid**（登记进 ADMIN-US-227 的契约）：条目沿用 `attention-item`，`data-kind="permission"`；动作沿用 `attention-action`，`data-action` 取 `export`、`discard`；无权访问页（`space-unavailable`，`data-reason="no-access"`）上的说明 `space-left-notice`，带 `data-reason`（本故事取 `removed`，ADMIN-US-272 的主动退出复用同一条说明并加 `left`）与 `data-unpushed`（保留的项数），说明上前往「此设备上的数据」的入口 `space-left-device-data`；标识不变，承载位置由常驻说明条改为无权访问页。通知行在现有通知分区里加 `data-notice-kind`，角色变更为 `role`（ADMIN-US-265 的 `notification-row` 沿用这个属性）。
- 用例迁移：`rxdb-admin-template/packages/collaboration/e2e/collaboration.spec.ts` 里「团队库经标准适配器读授权快照：……任务打开期间降为只读，不刷新页面即锁定（ADMIN-US-224 AC#1、AC#2、AC#6）」与「撤权：被撤成员立即从在线列表消失并锁定……（ADMIN-US-219）」两条。前者的降权段（断言「任务编辑权限已撤销」）按 AC#1 改写；后者今天断言回到「选择团队」页，按 AC#4 改为断言无权访问页与保留的项数，其余撤权与频道断言保留。

## 实现文件

- `rxdb-admin-template/packages/collaboration/src/client/controller.ts` —— `assertDraftAccess()`、`failure()`、`onRevoked()`、`lockTeam()` 改为「降权留在工作台、移出后锁定工作台的副本并显示无权访问页」
- `rxdb-admin-template/packages/collaboration/src/client/team-database.ts` —— 不改接口：订阅 ADMIN-US-227 补上的授权快照变化；单测桩（`client/team.testing.ts`）能发出降权与恢复两次变化
- `rxdb-admin-template/packages/collaboration/src/client/team-tasks.ts` —— 增加锁定工作台副本并关库的入口，`logout()` 不再用于撤权；条目上的「放弃修改」复用 ADMIN-US-232 的另起分支与改指
- `rxdb-admin-template/packages/collaboration/src/client/task-ledger.ts` —— 撤权置工作台级记录里的锁定标记（工作台级记录由 ADMIN-US-237 新增），守卫据此在刷新后落到无权访问页；不再调用按账号锁定的 `lock()`
- `rxdb-admin-template/packages/collaboration/src/client/access-change.ts`（新增）—— 权限变化条目（`permissionItem()`：读到这次降权的角色变更通知时写明调整人、`relatesTo` 指向它）、条目覆盖的通知（`coveredNotices()`：未读、变更后没有编辑权的全部）与条目消失后待补发的已读（`pendingReads()` / `writePendingReads()`，按 身份 × 工作台 记在本机记录里）
- `rxdb-admin-template/packages/collaboration/src/client/sync-workbench.ts` —— 内核现算权限变化条目；`#followNoticeReads()` 把覆盖的通知登记给控制器，条目在授权已知时消失就经 `read_notice` 标为已读，离线或没有完成的记进本机记录、联网后补发
- `client/mount.ts` —— 落后主干的常驻提示只写在分支芯片上（没有编辑权时不再写下一步，D-35）；点开角色变更通知留在通知页
- `rxdb-admin-template/packages/collaboration/src/client/device-copy.ts` —— 移除工作台副本时一并清掉待补发的已读
- `rxdb-admin-template/packages/collaboration/src/client/attention.ts`（ADMIN-US-227 新增，ADMIN-US-232 扩展形状与类型表）—— 登记 `permission` 类型与它的两个动作，以及它在通知扣除里的匹配规则
- `rxdb-admin-template/packages/collaboration/src/client/notifications-view.ts` —— 渲染角色变更通知（调整人、原角色与新角色，行上带 `data-notice-kind="role-changed"`）；控制器登记的被条目覆盖的通知不列出、不计未读
- `rxdb-admin-template/packages/collaboration/src/client/controller.ts` —— `heldNotices` 与 `holdNotices()`：内核登记的被条目覆盖的通知（只在本页有效，不落盘）
- `rxdb-admin-template/packages/collaboration/src/server/membership.ts` —— `member` 命令写角色变更通知：调整前后都是有效成员、权限集合确实变了、不是调整自己时写给被调整的人，详情是调整人、原角色、新角色与变更后的权限集合
- `rxdb-admin-template/packages/collaboration/src/model.ts` —— 通知类别清单登记 `role-changed`，详情类型 `RoleNoticeDetails`；类别列与详情列及其读写（`pg-workspace.ts`、`rows.ts`、`reader.ts`）已随 ADMIN-US-245 的迁移 `202612020245_invitation_preview_decline.sql` 交付，本故事不另加迁移
- `rxdb-admin-template/packages/collaboration/src/messages.ts` —— 条目、说明条、通知与拒绝原因的词条
- `rxdb-admin-template/apps/react/src/app/app.tsx` —— 接「工作台被锁定」事件，交给工作台守卫重新判定、显示无权访问页
- `rxdb-admin-template/apps/angular/src/app/app.ts` —— 同上
- `rxdb-admin-template/apps/vue/src/app/app-layout.vue` —— 同上
- `rxdb-admin-template/packages/collaboration/src/server/engine.spec.ts` —— 角色变更通知的写入条件：有变化才写、失去查看权不写、不通知操作者自己
- `rxdb-admin-template/packages/collaboration/src/client/controller.spec.ts` —— 降权留在工作台、命令被拒后的重读、移出后锁定副本、离线后补判
- `rxdb-admin-template/packages/collaboration/src/client/task-ledger.spec.ts` —— 工作台级的锁定标记与刷新后的判定；本机数据不受影响
- `rxdb-admin-template/packages/collaboration/src/client/access-change.spec.ts`、`client/sync-workbench.spec.ts`、`client/notifications-view.spec.ts` —— 条目、覆盖与补发已读、通知行与扣除
- `rxdb-admin-template/packages/collaboration/e2e/shell/permission-change.spec.ts` —— 三端用例：降权、放弃修改、恢复（含另一台设备上的已读）、角色变更通知的两个场景、断连降权、三个标签页、被移出与重新加入、只读后拉取、绕过界面的负例、未保存输入

## References

- [统一工作台与外壳减负：改动清单](../../plans/unified-workbench-tasks.md)
- [同步、空间与分支体验重做：方案与实施计划](../../plans/sync-workbench-redesign-tasks.md)
- [协作共享契约](../../collaboration-contract.md)：C01 的会话与离线访问矩阵、C07 的待办入口分工、C08、C12（失去查看权后的无权访问页）
- [决策 D-14～D-24](../../decisions.md#d-14单一数据通道)：D-15、D-16、D-18；D-10 第 3 条（撤权只锁团队，降权一半由 D-18 修订）；D-25、D-26
- [ADMIN-EPIC-006](../../epics/ADMIN-EPIC-006.md)
- 前置：[ADMIN-US-232 需要处理：分叉、结果不确定与会话过期](ADMIN-US-232-needs-attention-divergence-uncertain-session.md)（条目的来源接口与卡片、另起分支并改指）
- 前置：[ADMIN-US-241 角色预设与成员管理](ADMIN-US-241-role-presets-member-management.md)（`member` 命令结果带上变更前的权限集合、角色说明）
- 同阶段：[ADMIN-US-242 按角色显隐：菜单、路由、顶栏与页面入口同一口径](ADMIN-US-242-role-based-visibility.md)（功能权限表）
- 前序阶段：[ADMIN-US-234 只在此设备的内容：退出拦截、导出与移除](ADMIN-US-234-device-only-content-protection.md)（导出修改清单、「此设备上的数据」）、[ADMIN-US-231 「我的修改」页](ADMIN-US-231-sync-center.md)（放弃修改）、[ADMIN-US-237 进入共享工作台、路由与上下文恢复](ADMIN-US-237-space-switcher-routes-restore.md)（工作台守卫与无权访问页 `no-access`）
- 前序阶段：[ADMIN-US-227 同步工作台内核、三端同名绑定与顶栏同步组](ADMIN-US-227-sync-workbench-kernel-bindings-header.md)（授权快照的变化订阅、停用原因 `no-edit`、条目存储、角色常量与 `roleOf()`）、[ADMIN-US-238 工作台的实体页](ADMIN-US-238-team-space-entity-pages.md)（没有编辑权时的只读说明）
- 前序阶段：[ADMIN-US-235 合并之后的本机落地](ADMIN-US-235-after-merge-local-landing.md)（通知扣除机制）、[ADMIN-US-249 工作分支：保存即有分支与顶栏分支芯片](ADMIN-US-249-working-branch-and-branch-chip.md)（上下文区、修改清零规则）、[ADMIN-US-250 本机一致性保护：多标签页、切换与拉取期间不写错分支、撤销边界](ADMIN-US-250-local-consistency-multi-tab-undo-boundary.md)（独占段）
- 同阶段：[ADMIN-US-243 主干保护](ADMIN-US-243-space-settings-protection-stages.md)、[ADMIN-US-272 退出工作台与接任](ADMIN-US-272-leave-space-succession.md)（在类别列上登记各自的通知；272 复用无权访问页上的说明）
- 后续：[ADMIN-US-265 变更请求收件箱、通知与在线成员进入外壳](ADMIN-US-265-review-inbox-notifications-presence-in-shell.md)（铃铛）、[ADMIN-US-262 一步送审与请求合并](ADMIN-US-262-one-step-submit-request-merge.md)（被请求审核等通知类别；无需审核时的合并到主干）
- D-25 不交付：[ADMIN-US-261 直接推送到主干](../../archive/collaboration/ADMIN-US-261-direct-push-to-main.md)、[ADMIN-US-271 空间改名、归档与恢复](../../archive/collaboration/ADMIN-US-271-space-rename-archive-restore.md)
- 验证：[ADMIN-US-226 阶段 0 技术验证与平台缺口立项](ADMIN-US-226-tech-validation-platform-gap-stories.md)（已打开表单在授权变化时的行为）
- 旧故事：[ADMIN-US-203 团队操作权限与服务端隔离](ADMIN-US-203-permission-server-isolation.md)（AC#6 的客户端行为在降权情形下由本故事修订）
- 旧故事：[ADMIN-US-224 团队库接入标准 Supabase 适配器：身份核对、成员授权快照与按权限显隐](ADMIN-US-224-team-database-standard-grants.md)（AC#2 的后半句由本故事修订）
- 旧故事：[ADMIN-US-201 Supabase 邮箱验证码登录与会话恢复](ADMIN-US-201-supabase-email-otp-session.md)（AC#7 保留）
- 旧故事：[ADMIN-US-206 草稿云同步、跨设备续作与离线恢复](ADMIN-US-206-draft-sync-offline-recovery.md)（AC#5 只被接替一部分、对照表记为保留：撤权的一半由本故事接替，会话过期与服务端拒绝的一半由 ADMIN-US-232 接替）
- 旧故事：[ADMIN-US-214 评论通知与增强讨论协作](ADMIN-US-214-comment-notifications.md)（通知的读取与已读语义保留）
- 平台能力：[US-029 按作用域的成员写权限：实体声明作用域与所需权限，本地写入口快速拒绝，三端按行显隐入口](../../../../requirements/stories/core/US-029-rbac-owner-role-permission.md)
- 平台能力：[US-039 整库一个作用域：库里每一行都属于同一个团队时，实体不带作用域列也能按授权快照判定写入、三端按权限显隐](../../../../requirements/stories/core/US-039-instance-access-scope.md)
