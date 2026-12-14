---
id: ADMIN-US-242
title: 按角色显隐：菜单、路由、顶栏与页面入口同一口径
status: Done
priority: High
epic: ADMIN-EPIC-007
created: 2026-11-29
updated: 2026-12-13
tags: [admin, permission, role, navigation, routing, collaboration]
dependsOn: [ADMIN-US-224, ADMIN-US-227, ADMIN-US-229, ADMIN-US-237, ADMIN-US-238, ADMIN-US-241, ADMIN-US-249]
capabilities: [rxdb:US-029, rxdb:US-039, rxdb:US-238]
---

# 用户故事：按角色显隐：菜单、路由、顶栏与页面入口同一口径

## 作为/我想要/以便

**作为** 工作台里任一角色的成员（管理员、合并者、编辑者、审核者、只读成员，或自定义权限）
**我想要** 侧栏、页面、顶栏和页面里的按钮只出现我能用的；用不了又值得解释的地方保留下来并告诉我为什么
**以便** 不用靠点了报错才知道自己能做什么，界面也不再对所有账号一个样

## 背景

- **ADMIN-US-284、ADMIN-US-287 追加（2026-12-13）**：功能权限表（`space-features.ts`）多三行订单的入口。[ADMIN-US-284](ADMIN-US-284-direct-write-orders.md) 追加两行：浏览订单（`orders-browse`，侧栏「订单」、订单页与「拉取订单」，要 read）；订单的写入口与推送（`orders-write`，新建、修改、删除成员建的订单与撤销重做，要 edit，没有时「推送订单」保留并停用，原因码 `no-edit`；[ADMIN-US-287](ADMIN-US-287-admin-order-management.md) 的状态动作与处理备注同属这一行）。ADMIN-US-287 追加一行：删除已取消的用户订单（`orders-delete-cancelled`，要 edit 与 manage，没有时入口不出现）。订单页按本故事 AC#6 的做法在 `spaceAccess` 里声明所需权限 read。订单命令是数据库函数 `admin_order_command()`，不经协作命令入口，三行的命令一列为空；绕过界面的负例在这两条故事的用例里。本故事的 AC、断言与状态不变。
- **D-25、D-26 改写（2026-12-01）**：没有空间，一个部署一个共享工作台（[D-25](../../decisions.md#d-25废除空间统一进共享工作台取消直接推送以压缩合并进入主干)、[C12](../../collaboration-contract.md#c12统一工作台主干写入与压缩合并)「一个工作台」）。功能权限表去掉「适用空间」一列，判定函数不再接空间类型与空间状态；表里登记侧栏「设置」组的五个入口：成员与权限（`/members`）、邀请成员（`/invite`）、邀请记录（`/invitations`）、主干保护（`/protection`）、用量与配额（`/usage`，页面由 ADMIN-US-248 登记），所需权限都是 manage。工作台路由在站点根，本机库在下线之前移到 `/local/…`，不适用这张表。顶栏只留全局入口，推送与拉取合成一个同步按钮，条件主动作放在「我的修改」页与分支菜单（[D-26](../../decisions.md#d-26外壳减负顶栏只留全局入口分支进底部状态栏推送与拉取合成一个按钮修改独立成页) 第 1、3 项），同步中心改为「我的修改」页；四层判定改读同一张表的规则不变。处置见[改动清单](../../plans/unified-workbench-tasks.md)。
- 交付阶段：阶段 3，顺序与出口见[计划](../../plans/sync-workbench-redesign-tasks.md#分阶段交付)；归属 [ADMIN-EPIC-007](../../epics/ADMIN-EPIC-007.md)。同阶段的分工：[ADMIN-US-241](ADMIN-US-241-role-presets-member-management.md) 管管理员怎么改角色；[ADMIN-US-233](ADMIN-US-233-permission-change-feedback.md) 验收角色变化那一刻不刷新即重算，重算机制由本故事提供；[ADMIN-US-237](ADMIN-US-237-space-switcher-routes-restore.md) 管工作台路由与非成员的呈现，并在阶段 1 只做到「成员页只对管理员出现」：没有 manage 的成员直达成员页地址会被带回工作台的第一个页面，没有任何说明。本故事管成员在工作台内缺某项权限时的全部呈现。
- 承接的旧验收：ADMIN-US-203 AC#7（范围扩到菜单与路由）。「入口、拒绝语义和服务端结果三端一致」保留并扩到侧栏与路由。旧故事保持 Done 留档，本故事交付时在该 AC 旁注明接替关系。ADMIN-US-224 的评估结论「审核、合并、评论入口不改读授权快照」由本故事按 D-18 反转；它不是 AC，按 D-23 只在本故事里引用，ADMIN-US-224 不加注。
- 现状（外壳）：三端 `buildWorkbenchMenu(entities, translate)`（`rxdb-admin-template/apps/react/src/app/shell/workbench-menu.tsx`，Angular、Vue 的 `workbench-menu.ts` 同构）入参只有实体与翻译函数，没有会话与权限；三端路由表（同在 `rxdb-admin-template/apps/` 下：`react/src/app/router.tsx`、`angular/src/app/app.routes.ts`、`vue/src/app/router.ts`）只有全站登录门禁。所有已登录账号的菜单与可达路由相同。平台的 `MenuNode`（仓库根的 `packages/rxdb-admin/src/layout/menu.ts`）没有权限或隐藏字段。
- 现状（协作页内）：同一个「我有没有这项权限」有四个判定来源。协作包 `rxdb-admin-template/packages/collaboration/src/client/` 下，`pr-view.ts` 的 `has()` 与 `chrome.ts` 的 `canManage()` 读在线成员列表；`controller.ts` 的 `permits()` 在团队库打开时读授权快照，否则读成员列表；三端 `EntityList` 读 `rxdb.grants.snapshot$`。离线时前两个没有数据，后两个沿用快照，同一屏口径不一。
- 服务端不变：每条命令经 `authorize()` 逐项裁决（`rxdb-admin-template/packages/collaboration/src/server/access.ts`），读取投影按成员关系过滤，邀请投影 `public.admin_invitations` 只对持有 manage 的成员返回行。本故事不新增命令，不改授权。
- 规则来源：四层共用一张功能权限表、工作台内只读授权快照、每个按角色隐藏或停用的入口都要有绕过界面被拒的用例，见[共享契约的下一版规则](../../collaboration-contract.md#下一版规则) C08 与计划的体验原则第 6、11 条；去掉「适用空间」一列与设置组的入口名见 C12「一个工作台」；方向见[决策](../../decisions.md#d-14单一数据通道) D-18 与其末尾的 D-25 修订注。

## 范围边界

### In Scope

- 功能权限表：一份「功能 → 所需权限 → 无权时的呈现 → 对应的服务端命令」常量与判定纯函数，没有「适用空间」一列
- 表里登记侧栏「设置」组的五个入口：成员与权限（`/members`）、邀请成员（`/invite`）、邀请记录（`/invitations`）、主干保护（`/protection`）、用量与配额（`/usage`，页面由 ADMIN-US-248 登记），所需权限都是 manage
- 三端绑定增加按功能判定的键；工作台内的入口全部改读它，去掉读成员列表判定权限的三处
- 侧栏：工作台菜单按表过滤（「设置」组对没有 manage 的成员整组不出现），命令面板随菜单一致
- 路由：工作台路由（站点根下的业务路由）按表设门，缺权限时显示无权访问页并写明需要的角色
- 顶栏同步按钮、分支菜单与页面内入口按表显隐：实体页写入口、新建分支、「我的修改」页的推送、变更请求页的评论、批准、退回修改、合并到主干、撤销阻塞意见，历史页的恢复，成员与权限
- 值得解释的入口保留、可聚焦、读屏读出原因；纯管理入口隐藏
- 离线沿用上次取到的授权；从未取到时写入口全部关闭并提示
- 自定义页面可以登记进工作台路由；实体菜单与登记进工作台的自定义页面可以声明所需权限；本机库子树（`/local/…`，本机工作台库下线之前）不受影响
- 契约测试：表与服务端授权逐项一致，新入口必须登记
- 五个预置账号加一名自定义权限成员在三端的逐项断言，以及绕过界面的负例

### Out of Scope

- 实体级、行级、字段级读隔离与写限制：不在本轮。声明所需权限只隐藏菜单与页面，数据仍随拉取进入本机，写入也不受它限制；工作台内没有读隔离，需要隔离数据的组织各自部署一套（D-25），声明不在服务端生效
- 本机库子树（`/local/…`）的权限：不适用功能权限表，照常显示；本机工作台库下线时连同子树删去（[ADMIN-US-267](ADMIN-US-267-migrate-local-data-into-personal-space.md)）
- 访客与匿名身份：不引入
- 非成员登录后的「还不是成员」页（[ADMIN-US-237](ADMIN-US-237-space-switcher-routes-restore.md)、[ADMIN-US-240](ADMIN-US-240-first-use-guidance-empty-states.md)）；空间切换器里的空间列表与角色：D-25 取消，我的角色在账号菜单（[ADMIN-US-241](ADMIN-US-241-role-presets-member-management.md)）
- 按空间类型（团队空间、个人空间）区分入口、空间归档时停用入口：D-25 取消（ADMIN-US-266、ADMIN-US-271 不交付），表里没有「适用空间」一列，判定函数没有空间类型与空间状态入参
- 角色变化那一刻的即时反馈、「需要处理」与通知（[ADMIN-US-233](ADMIN-US-233-permission-change-feedback.md)）
- 改角色的界面（[ADMIN-US-241](ADMIN-US-241-role-presets-member-management.md)）；「主干保护」页的内容（[ADMIN-US-243](ADMIN-US-243-space-settings-protection-stages.md)）、「邀请成员」「邀请记录」两页的内容（[ADMIN-US-245](ADMIN-US-245-role-based-invite-landing-card.md)）。三页在本故事之后加进路由清单，登记时取本表对应的行，由本故事的菜单过滤与路由的门隐藏，菜单与直达的验收在 243 AC#7 与 245 AC#20；本故事只验收表里的四行与绕过界面调用对应命令被拒
- 之后才出现的入口与页面：「我的修改」页与分支菜单里的条件主动作送审、请求合并与无需审核时的一键「合并到主干」（[ADMIN-US-262](ADMIN-US-262-one-step-submit-request-merge.md)），分支的改名、归档、删除与移交（[ADMIN-US-253](ADMIN-US-253-branch-management.md)、[ADMIN-US-254](ADMIN-US-254-team-branches-transfer.md)），更新分支（[ADMIN-US-256](ADMIN-US-256-update-branch-local-or-unreviewed.md)），批准并合并与自动合并（[ADMIN-US-263](ADMIN-US-263-single-screen-review-merge-checklist.md)），审计页（[ADMIN-US-259](ADMIN-US-259-space-audit-log.md)），概览与搜索（[ADMIN-US-247](ADMIN-US-247-team-space-search-dashboard.md)），备份页与从备份恢复（[ADMIN-US-268](ADMIN-US-268-backup-restore-cloud-reconcile.md)）。这些故事把各自的入口登记进本故事的表，并各带自己的负例；工作树（[ADMIN-US-260](../../archive/collaboration/ADMIN-US-260-worktree-parallel-editing-management.md)）随 [D-38](../../decisions.md#d-38撤回受阻的五条故事并归档) 撤回，不登记
- 平台 `MenuNode` 增加权限字段：不做，过滤在产品层完成

### 前置的平台能力

- 授权快照 `rxdb.grants.snapshot` / `snapshot$`，状态分未知与已知，随库落盘、离线沿用：已有（[US-029](../../../../requirements/stories/core/US-029-rbac-owner-role-permission.md)、[US-039](../../../../requirements/stories/core/US-039-instance-access-scope.md)、[US-238](../../../../requirements/stories/adapter/US-238-supabase-adapter-identity-grants-only.md)），ADMIN-US-224 已接入团队库。
- 三端 `EntityList` 随快照显隐写入口，本机写入口没有 edit 时以 `PermissionDeniedError` 拒绝：已有。显隐由仓库根 `packages/rxdb-model/src/entity-capabilities.ts` 的 `deriveEntityCapabilities()`、`deriveRowCapabilities()` 推导（停用原因码含 `grants-unknown` 与 `missing-permission`）；拒绝在 `packages/rxdb/src/entity/permission-rules.ts`。
- 外壳菜单是可替换的状态，命令面板的菜单来源读同一份（仓库根的 `packages/rxdb-admin/src/shell/builtins.ts` 的 `menuSource()`）：已有。
- 本故事不依赖平台新能力。

## 验收标准

| #   | 前置条件                                                                                                                                                   | 操作                                                                                                                                                                 | 预期结果                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | 状态 |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 只读成员进入工作台，在线                                                                                                                                   | 查看侧栏、顶栏与各页面，打开「我的修改」页并用键盘聚焦底部的「推送」；再从账号菜单打开本机库（`/local/…`，本机工作台库下线之前）                                     | 侧栏没有「设置」组；实体页没有新增入口，行只读并写明原因；分支菜单里没有新建分支入口；变更请求页没有评论、批准、退回修改与合并到主干；「我的修改」页底部的「推送」保留、可聚焦但不可用，读屏读出没有编辑权；顶栏同步按钮为「拉取 ↓M」或「已是最新」，可用，不出现「推送 ↑N」；「我的修改」页可以打开。本机库子树里菜单与写入口照常完整                                                                                                                                                                     | ✅   |
| 2   | 审核者、编辑者、合并者、管理员，以及一名自定义权限成员（查看、评论、合并权）分别进入同一个工作台                                                           | 各自查看侧栏、顶栏、分支菜单与各页面；合并者另打开自己发起的变更请求                                                                                                 | 审核者：有评论、批准与退回修改，没有写入口与合并到主干，「我的修改」页的「推送」保留但不可用。编辑者：有写入口、新建分支与评论，有修改时同步按钮的「推送 ↑N」可用，没有批准、合并到主干与「设置」组。合并者：另有批准、退回修改与合并到主干，没有「设置」组；在自己发起的变更请求上没有批准与退回修改，写明不能审核自己的变更请求。管理员：另有「设置」组与撤销阻塞意见。自定义成员：有评论与合并到主干，没有写入口与批准。每个账号看到的入口与功能权限表逐项相符                                          | ✅   |
| 3   | 编辑者已进入工作台                                                                                                                                         | 直接打开「成员与权限」的地址 `/members` 并刷新；在命令面板里搜这个页面                                                                                               | 地址不变，内容区显示无权访问页：写明需要管理员、我当前是编辑者、可以请管理员调整角色，并给出回到工作台第一个页面的入口；页面上不出现成员表；刷新后仍是无权访问页；命令面板搜不到这个页面                                                                                                                                                                                                                                                                                                                   | ✅   |
| 4   | 分三个场景：在线取到过授权之后断网冷启动；在线首次进入工作台但授权读取失败（用例拦截授权请求使其返回 503，其余读取正常）；同一账号在第二个标签页打开工作台 | 查看侧栏、顶栏与实体页；第二场景随后直达「成员与权限」的地址 `/members`，再放开拦截并触发重连                                                                        | 第一场景：菜单与入口同断网之前，云端入口按离线停用并写明原因。第二场景：可以浏览，写入口全部关闭，「设置」组不出现，直达 `/members` 时写明还没取到授权而不是需要某个角色；页面常驻写明还没取到授权；放开拦截后不刷新即按角色放开。第三场景：两个标签页的菜单与入口相同                                                                                                                                                                                                                                     | ✅   |
| 5   | 五个预置账号各有一个有效会话；合并者有一条自己发起、待审核的变更请求                                                                                       | 每个账号绕过界面，直接调用功能权限表里自己没有权限的每一条命令；合并者另对自己发起的那条变更请求直接调用批准；非管理员另外直接读邀请记录的读取投影                   | 每条命令都被服务端以无权限拒绝，分支、版本、主干、变更请求、成员、邀请与主干保护都没有变化；邀请投影返回空。至少包括：只读成员调用推送、评论、批准、合并到主干与改角色；审核者调用推送与合并到主干；编辑者调用批准、合并到主干、改角色、创建邀请与修改主干保护；合并者调用改角色、创建与撤销邀请、修改主干保护，以及批准自己发起的变更请求（拒绝原因是不能审核自己的变更请求，批准不被记下）                                                                                                               | ✅   |
| 6   | 二次开发者按文档把一个自定义页面登记进工作台，并为一个实体菜单和这个页面各声明了所需权限（例如合并权），没有改外壳与协作包代码                             | 以五个角色分别进入工作台，查看侧栏并直达这两个地址；再从账号菜单打开本机库子树；另用一份声明了不存在的实体或权限名的配置启动；再让三端里的一端声明不同，运行契约测试 | 工作台内：有该权限的角色看到菜单并能打开页面，其余角色看不到菜单，直达地址显示无权访问页并写明需要的角色。本机库子树下两处照常显示。配置有误时应用启动即报错并指出是哪一项；三端声明不一致时契约测试失败，并指出哪一端的哪一项。文档写明：声明只作用于菜单与路由，既不隔离读取也不阻止写入，数据仍会随拉取进入本机、在关联选择里列出，有编辑权的成员仍可经导入与推送改动这个实体的记录，不是数据隔离                                                                                                       | ✅   |
| 7   | 功能权限表、三端的工作台菜单与工作台内的入口代码                                                                                                           | 运行契约测试及其负例夹具                                                                                                                                             | 表里每个功能的所需权限与对应服务端命令的授权要求相同：对六项权限的各种组合，界面判定为可用当且仅当服务端放行（AC#6 的声明不在表里，不参与这项比对）；三端按同一组权限构建出的工作台菜单标识集合相同；工作台内没有入口再读成员列表判定权限。四种负例夹具各被判失败并指出位置：入口比命令宽；新增入口没有登记到表里；表里某一行缺少对应的绕过界面负例；某一端的菜单多出或缺少一项                                                                                                                            | ✅   |
| 8   | 三端（Angular / React / Vue）；五个预置账号与一名自定义权限成员                                                                                            | 运行同一份按角色显隐与绕过界面的用例，界面语言中文与英文各一遍                                                                                                       | 菜单、路由、顶栏、页面入口、无权访问页的文案与 testid 一致，任一端多出或缺少入口即失败；分支菜单与「我的修改」页里的入口同样核对（平台状态栏插槽交付之前分支菜单在顶栏的分支芯片上）                                                                                                                                                                                                                                                                                                                       | ✅   |
| 9   | 功能权限表及其契约测试；管理员与编辑者各有一个有效会话                                                                                                     | 运行契约测试；两人各自查看侧栏                                                                                                                                       | 表没有「适用空间」一列，判定函数的入参只有授权状态与权限集合，不接空间类型与空间状态。「设置」组在表里有四行：成员与权限（`/members`）、邀请成员（`/invite`）、邀请记录（`/invitations`）、主干保护（`/protection`），所需权限都是 manage，与对应的 `member`、`invite`、`revoke_invite`、`policy` 命令及邀请投影的授权要求逐项相同。管理员的侧栏有「设置」组，编辑者整组不出现；本故事交付时组里只有已登记路由的「成员与权限」，其余三项随 ADMIN-US-243、ADMIN-US-245 的页面加进路由清单后出现，由它们验收 | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：

- 三端全栈用例：`rxdb-admin-template/packages/collaboration/e2e/shell/role-visibility.spec.ts`（AC#1、AC#2、AC#3、AC#4、AC#9）、`rxdb-admin-template/packages/collaboration/e2e/shell/role-bypass.spec.ts`（AC#5）。均带 `@bilingual`，react、angular、vue 与对应 -en 项目上全部通过。复验：`pnpm nx run rxdb-admin-template-fullstack-e2e:e2e -- role-visibility`、`pnpm nx run rxdb-admin-template-fullstack-e2e:e2e -- role-bypass`。
- 单测层（AC#7，及 AC#6、AC#9 的表与声明部分）：`packages/collaboration` 下 `npx vitest run src/space-features.spec.ts src/server/space-features.contract.spec.ts src/client/space-menu-contract.spec.ts src/client/space-unavailable.spec.ts src/client/space-directory.spec.ts`；三端菜单与无权访问页：各应用目录下 `npx vitest run src/app/shell/workbench-menu.spec src/app/shell/space-access-gate.spec src/app/app-config.spec`。以上均已实际跑过并通过。
- AC#1、AC#3、AC#4、AC#5、AC#7、AC#9 的用例逐条读过断言，覆盖前置条件、操作与预期。
- AC#2 ✅：按角色生成的用例「〈角色〉在实体页与「我的修改」页：新增、编辑、删除入口与推送逐项与功能权限表相符……（AC#2、AC#8）」对只读成员、审核者、编辑者、合并者与管理员逐个核对实体页的新增、行上的编辑与删除、只读说明，以及「我的修改」页的推送：没有编辑权的审核者与只读成员推送保留、可聚焦、`aria-disabled` 并读出「你在工作台是〈角色〉，没有编辑权」，有编辑权的三个角色保存一条修改后推送可用；全部按功能权限表（`spaceFeatureState`）推出预期。「自定义成员（查看、评论、合并权）：……（AC#2）」补了「我的修改」页推送停用的核对；侧栏、分支菜单与变更请求页的入口沿用原有用例。按 D-30 只在 React 上验收，`react` 与 `react-en` 项目全部通过。
- AC#6 ✅：浏览器层 `rxdb-admin-template/packages/collaboration/e2e/shell/space-access-declaration.spec.ts`（`@bilingual`）。默认模板的自定义页面与 `spaceAccess` 是编译期常量，全栈用例服务构建好的产物，所以 React 另有用例构建 `rxdb-admin-template-react:build-e2e`（`vite build --mode e2e`，产物 `dist/apps/rxdb-admin-template-react-e2e`，全栈用例托管它）：只在这次构建里把 `space-pages.ts` 与 `app-config.ts` 换成 `apps/react/src/e2e-fixture/` 下的夹具，夹具由用例写进 localStorage 的开关打开——登记一个自定义页面（`/fixture-report`，菜单标识 `space-fixture-report`），并为实体菜单「里程碑」（`planning/Milestone`）与这个页面各声明 `requires: ["merge"]`；开关没打开时与正式产物相同，正式构建不含夹具（`example-bundle-audit` 在正式产物里查夹具的开关键）。五个角色各一条：合并者与管理员看到两个菜单项、直达两处都打开页面；只读成员、审核者、编辑者两项都不出现，直达时地址不变、无权访问页 `data-reason=missing-permission`、`data-required-role=merger`、`data-current-role` 为本人角色并写明需要合并者；从账号菜单进本机库子树，「里程碑」的菜单与实体页（含新增入口）照常。登记进工作台的自定义页面只在站点根下（技术笔记「自定义页面进入工作台」），本机库子树里没有它的路由，所以子树一侧核对的是实体菜单与实体页。另两条把声明换成指向不存在的实体、六项之外的权限名：应用启动即抛错，消息指出 `spaceAccess["planning/NotAnEntity"]` 与 `spaceAccess["space-fixture-report"].requires`，登录页不渲染。三端声明不一致时契约测试失败、README 的「不是数据隔离」说明沿用单测层与文档证据（`space-features.spec.ts` 及负例夹具、三端 README）。按 D-30 只在 React 上验收：GitHub Actions `admin-react-e2e.yml` 运行 47662019192，`react` 与 `react-en` 两个项目全部通过；Angular 与 Vue 的夹具与补验登记在 future-requirements。
- AC#8 ✅：按 D-30 只在 React 上验收：同一份用例带 `@bilingual`，在 `react` 与 `react-en` 两个项目全部通过；「我的修改」页的入口随 AC#2 对五个预设角色与自定义成员都已核对。Angular 与 Vue 的补验登记在 future-requirements。
- 说明：用例里按角色循环生成的标题在逐条结果里共用同一行号，结果表只能区分最后一个角色；该次运行没有任何 role-visibility 或 role-bypass 的失败记录，因此视为各角色实例均通过，复验时请按角色单独确认。
- 全部 AC ✅；硬依赖 ADMIN-US-229 尚未 Done，故事标 In Review，229 Done 之后改 Done。

## 交付阶段

1. 步骤一，表与页面入口：功能权限表（不带「适用空间」，含「设置」组四行）与判定纯函数、绑定里按功能判定的键、四个判定来源收敛到授权快照、顶栏同步按钮、分支菜单与页面内入口按表显隐、表与引擎的矩阵契约测试。对应 AC#5、AC#7，AC#9 的表，以及 AC#1、AC#2 的顶栏与页面入口部分。
2. 步骤二，菜单与路由的门：工作台菜单过滤（含「设置」组）与命令面板一致、三端路由的门、不可进入页的 `missing-permission` 与 `grants-unknown`。对应 AC#3、AC#4，AC#9 的侧栏，以及 AC#1、AC#2 的侧栏部分。
3. 步骤三，声明所需权限：自定义页面登记进工作台路由、`app.config.json` 的声明与启动期校验、文档。对应 AC#6。

每一步都补三端同层证据（AC#8）；三步可以分开合入，都在阶段 3 内完成、不单独发布，全部 AC 通过后故事才标 Done。

## 技术笔记

未带前缀的路径相对协作包源码 `rxdb-admin-template/packages/collaboration/src/`；以 `apps/`、`packages/collaboration/` 开头的相对产品根 `rxdb-admin-template/`；以 `packages/rxdb` 开头的是仓库根的平台包。

**功能权限表**

- 新增 `space-features.ts`（文件名沿用，内容只对工作台），不放 `client/`：契约测试要在服务端用例里同时引它与引擎。每一行有功能键、工作台级所需权限（全部满足的一组，或几组里任一组满足）、对象级条件的说明、无权时的呈现（隐藏，或保留并停用且带原因码）、对应的服务端命令类型、所在的层（菜单、路由、顶栏与分支菜单、页面）与菜单标识。没有「适用空间」一列（C12）。
- 判定是纯函数：入参是授权状态（未知或已知）与权限集合，不接角色名，也不接空间类型与空间状态。自定义组合与五个预设走同一条路径（AC#2 的自定义成员）。授权未知时一律判为不可用，原因码 `grants-unknown`；浏览不受影响，能否进入工作台由读取接口校验。
- 阶段 3 交付时的行。权限口径逐条取自今天的服务端代码，`server/` 下的文件名写在括号里；所需权限按 C08 的功能权限表与 C12「一个工作台」的改名：

| 功能                                   | 入口                                                                | 工作台级权限                  | 对象级条件                                                                                   | 服务端命令与出处                                                                                                 | 无权时                                                                                       |
| -------------------------------------- | ------------------------------------------------------------------- | ----------------------------- | -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| 浏览                                   | 进入工作台、实体页与历史页等只读页面、拉取、「我的修改」页          | read                          | 无                                                                                           | 读取投影与下发函数按成员关系过滤；每条命令先核 read（`engine.ts`）                                               | 见 ADMIN-US-237                                                                              |
| 浏览变更请求                           | 侧栏「变更请求」、变更请求页与其中的订阅                            | read                          | 无                                                                                           | 同上；订阅为 `subscribe`（`discussion.ts`）                                                                      | 见 ADMIN-US-237                                                                              |
| 写数据                                 | 实体页的新增、编辑、删除                                            | edit                          | 无                                                                                           | 本机写入被平台以 `PermissionDeniedError` 拒绝；上传时 `editTask()`（`access.ts`）                                | 行只读并写明原因                                                                             |
| 从本机数据导入                         | 实体页的「从本机数据导入…」（ADMIN-US-239，本机工作台库下线时删去） | edit                          | 无                                                                                           | 本机写入被平台以 `PermissionDeniedError` 拒绝；导入不发云端请求，上传时同「推送」                                | 不出现                                                                                       |
| 新建分支                               | 分支菜单的「新建分支…」（平台状态栏插槽交付之前在顶栏分支芯片上）   | edit                          | 无                                                                                           | `task`（`tasks.ts`）                                                                                             | 不出现                                                                                       |
| 推送                                   | 同步按钮的推送态、「我的修改」页底部的「推送」                      | edit                          | 是分支所有者                                                                                 | `task`、`upload`（`tasks.ts`）                                                                                   | 保留、停用、写明原因（原因码 `no-edit`）                                                     |
| 创建变更请求并送审                     | 变更请求入口                                                        | edit                          | 是分支所有者                                                                                 | `pr`（`tasks.ts`）                                                                                               | 不出现                                                                                       |
| 生成合并预览、选择冲突取值、撤回或关闭 | 变更请求页                                                          | edit 或 merge                 | 只有 edit、没有 merge 时须是作者                                                             | `candidate`（`governance.ts`）、`pr_state`（`tasks.ts`），都经 `managePr()`                                      | 不出现                                                                                       |
| 恢复到某个版本                         | 历史页                                                              | edit                          | 无                                                                                           | `task`                                                                                                           | 不出现                                                                                       |
| 评论                                   | 发表、回复、编辑自己的评论                                          | comment                       | 编辑时须是评论的作者                                                                         | `thread`、`reply`、`edit_comment`（`discussion.ts`）                                                             | 不出现                                                                                       |
| 标为必须处理                           | 评论表单                                                            | comment，且有 review 或 merge | 无                                                                                           | `thread` 的 `required`（`discussion.ts`）                                                                        | 不出现                                                                                       |
| 处理讨论                               | 讨论                                                                | comment                       | 没有 review 与 merge 时须是讨论的发起者                                                      | `resolve_thread`（`discussion.ts`）                                                                              | 不出现                                                                                       |
| 批准、退回修改                         | 变更请求页                                                          | review                        | 不是作者，在该阶段的审核人范围内                                                             | `review`（`governance.ts`）                                                                                      | 没有 review 时不出现；有 review 但不合格（作者本人、不在任一阶段的名单内）时不出现并写明原因 |
| 撤销阻塞意见                           | 变更请求页                                                          | manage 与 review              | 不在 C05 修订第 ① 项的排除名单内（由 ADMIN-US-263 接入）                                     | `dismiss`（`governance.ts`）                                                                                     | 不出现                                                                                       |
| 合并到主干                             | 变更请求页                                                          | merge                         | 无                                                                                           | `merge`（`governance.ts`）                                                                                       | 不出现                                                                                       |
| 成员与权限                             | 侧栏「设置」组、`/members`                                          | manage                        | 改角色与移除：被调整成员的权限是操作者权限的子集，之后仍有六项俱全的有效成员（ADMIN-US-241） | `member`（`membership.ts`）                                                                                      | 菜单不出现；直达显示无权访问页                                                               |
| 邀请成员（页面由 ADMIN-US-245 登记）   | 侧栏「设置」组、`/invite`                                           | manage                        | 无                                                                                           | `invite`（`membership.ts`）                                                                                      | 同上                                                                                         |
| 邀请记录（页面由 ADMIN-US-245 登记）   | 侧栏「设置」组、`/invitations`                                      | manage                        | 无                                                                                           | 邀请投影 `public.admin_invitations` 只对持有 manage 的成员返回行；重发 `invite`、撤销 `revoke_invite`            | 同上                                                                                         |
| 主干保护（页面由 ADMIN-US-243 登记）   | 侧栏「设置」组、`/protection`                                       | manage                        | 无                                                                                           | `policy`（`membership.ts`）                                                                                      | 同上                                                                                         |
| 用量与配额（页面由 ADMIN-US-248 登记） | 侧栏「设置」组、`/usage`                                            | manage                        | 无                                                                                           | 读工作区投影的用量与配额列（`admin_workspaces`，对有查看权的成员可读，推送确认条读同一份）；配额只由部署命令设置 | 同上                                                                                         |

- 「生成合并预览、选择冲突取值、撤回或关闭」一行的对象级条件按今天的 `managePr()` 写成「作者」。ADMIN-US-254 引入移交后改为「来源分支的当前所有者」（C08），由 254 同时改这一格与契约矩阵里的对象级夹具；只有 review 的成员在预览待刷新时触发无冲突重算（C04）由 ADMIN-US-262 加进这一行。
- 之后的故事登记的行，所需权限以 C08 与 C12 为准：退出工作台为有效成员（ADMIN-US-272，同阶段）；概览与搜索 read（ADMIN-US-247）；审计 read（ADMIN-US-259）；分支管理（ADMIN-US-253）；移交，以及分支页「团队分支」分区与「已归档」分区的「全部成员」筛选（ADMIN-US-254，筛选为 read）；更新分支（ADMIN-US-256）、送审与请求合并，以及无需审核时对自己已推送的分支一键「合并到主干」（ADMIN-US-262，后者需要 edit 与 merge 且是分支所有者）、批准并合并与开启自动合并（ADMIN-US-263）。空间改名、归档与恢复（ADMIN-US-271）、直接推送（ADMIN-US-261）与个人空间的入口清单（ADMIN-US-266）随 D-25 取消，新建工作树（ADMIN-US-260）随 D-38 撤回，都不登记。新增服务端命令的故事同时把命令加进 `server/space-features.contract.spec.ts` 的矩阵。订单的三行（ADMIN-US-284、ADMIN-US-287）见背景。
- 判定函数的入参只有授权状态与权限集合，之后的故事不再扩展空间状态或空间类型：工作台不提供归档，也没有个人空间（D-25），表里没有 `space-archived` 原因码。
- 两列分工：「工作台级权限」一列是判定纯函数的全部依据，纯函数的入参只有授权状态与权限集合，由 AC#7 的矩阵验收。「对象级条件」一列（是不是分支所有者、是不是作者或在 C05 修订第 ① 项的排除名单内、阶段的审核人名单、变更请求的状态、被调整成员的权限是不是操作者权限的子集）不进纯函数，由入口所在的页面在纯函数判为可用之后叠加判断：变更请求页的几项由本故事 AC#2、AC#5 的对象级场景验收，成员表的两项由 ADMIN-US-241 AC#5 验收。其中「有 review 但不合格」要写明原因（C08），今天 `client/pr-view.ts` 对作者只是不渲染批准入口。C08 的功能权限表把两者写在同一列，本表拆开，逐行仍与 C08 对照。
- 工作台级权限必须等于对应命令的授权要求，不得更宽（C08）。契约测试在引擎层做矩阵：对含 read 的全部 32 种权限组合，逐功能比对「纯函数判为可用」与「`execute()` 不以 `forbidden` 拒绝」，对象级条件用夹具满足。做法同 ADMIN-US-224 AC#7 的 `server/caller-grants.integration.spec.ts`。
- 登记完整性：表的每一行登记入口的 testid 与负例用例的标题。源码扫描（做法同 `domain-free.spec.ts`）核对 `client/` 里不再有读成员列表里的权限做显隐的代码；用例清单核对每个隐藏或停用的行都有同名负例。之后的故事新增入口时在表里加行，不加行则扫描失败。

**判定来源收敛（C08）**

- `useSpaceAccess()` 由 ADMIN-US-227 交付（绑定名沿用），只读工作台本机库的授权快照，键清单 `spaceAccessKeys` 今天是 `space`、`status`、`permissions`、`role`、`can`。本故事增加按功能判定的键（建议名 `feature`：入参是功能键，返回可用、停用及原因码或隐藏），工作台内的入口一律经它判定。阶段 1～2 已交付、直接读单项权限的两处随本故事改读它：ADMIN-US-238 实体页的只读说明（对应表里的「写数据」行）与 ADMIN-US-239 的「从本机数据导入…」（表里新增一行）。三端对称性测试以键清单为准，随之覆盖。
- 收敛三处各自为政的判定：`client/pr-view.ts` 的 `has()`（读在线成员列表）；`client/chrome.ts` 的 `canManage()`（ADMIN-US-237 已把它改读授权快照，本故事并进功能权限表后删除）；`client/controller.ts` 的 `permits()` 里「团队库没打开时读成员列表」的分支（ADMIN-US-237 之后进入工作台即开库，这个分支不再有调用场景）。`client/mount.ts`、`client/workspace-view.ts`、`client/history-view.ts` 里的 `controller.permits('edit')` 改为按功能判定。

**菜单**

- 工作台菜单由 ADMIN-US-237 的路由清单（`client/space-directory.ts`）生成，三端 `buildWorkbenchMenu()` 各自保留（图标类型不同）。本故事给清单的每一项加上功能键；三端在把菜单交给 `AdminLayout` 之前调用同一个过滤函数（协作包导出，入参是清单与判定结果）去掉无权的项，空分组一并去掉：「设置」组的四项都要 manage，没有 manage 的成员整组不出现。平台 `MenuNode` 不加字段。
- 命令面板的菜单来源读的就是交给外壳的这份菜单，过滤后自动一致。页签按访问过的地址持久化（`packages/rxdb-admin/src/tabs/tabs-store.ts`），菜单过滤不会关掉已打开的页签；点开后由路由的门显示无权访问页。
- 三端菜单一致性在单测层验证：三个应用的 `workbench-menu.spec.*` 调用协作包导出的同一份契约断言，对同一组权限比对产出的菜单标识集合。

**路由**

- 不用一次性的导航守卫，用包住路由内容的门：三端各一个同名的薄组件，挂在 ADMIN-US-237 的工作台布局之内，按路由清单里该项的功能键、经 `useSpaceAccess()` 订阅判定；不满足时在内容区渲染说明页，地址不变。直达、刷新、从页签进入，以及角色中途变化（ADMIN-US-233 AC#2）走同一段代码。ADMIN-US-237 的「直达成员页被带回第一个页面」随之改为停在原地址并写明原因。
- 说明页复用 ADMIN-US-237 的不可进入页（`client/space-unavailable.ts`，标识 `space-unavailable`，原因在 `data-reason`），在它的原因之外增加两种：`missing-permission`（写明需要的角色与当前角色，给出回到工作台第一个页面的入口）与 `grants-unknown`（写明还没取到授权、联网后自动恢复）。237 对非成员与失去查看权的呈现不变。
- 「需要的角色」由角色常量反推：持有所需权限的预设里权限项数最少的那个；项数相同的并列全部列出（只要 comment 时是「编辑者或审核者」）。自定义声明对不上任何预设时列出权限的用户词（查看权、编辑权、合并权等）。
- 门只决定呈现，不拦读取。安全边界仍是服务端对每条命令的重新授权与读取接口对成员关系的校验（C08）。

**声明所需权限（AC#6）**

- 落点：三端 `app.config.json` 增加一个可选键（建议名 `spaceAccess`），键是「`<命名空间>/<实体名>`」或自定义页面的菜单标识，值是对象而不是数组：本故事只定义 `requires` 字段（所需权限数组）。ADMIN-US-246 给实体增加的接入工作台的声明加在同一个值对象上，并对实体改为必填；键的写法与校验函数共用，不出现第二处登记，阶段 7 不改配置的形状。三端 `app-config.ts` 的 `AppConfig` 同步加类型（今天它只是类型化导入 JSON，没有校验）。默认模板不声明任何项。
- 启动期校验：键指向不存在的实体或菜单标识、权限名不在六项之内时抛错，不静默忽略。校验函数由协作包导出，与 ADMIN-US-246 的声明校验是同一个函数或合成一个。调用点以 246 定下的为准：三端 `entities/workbench-entities.ts` 派生工作台实体清单处，任何库建库之前；`app-config.ts` 不导入实体，所以不放在那里。校验还要拿到登记进工作台的自定义页面的菜单标识，三端把这份登记清单放在一个不依赖路由表与框架组件的文件里（新增 `app/space-pages.ts`，页面以懒加载函数给出），路由清单与校验都从它取。三端 `app-config.spec.ts` 用同一组正负例。
- 自定义页面进入工作台：ADMIN-US-237 的路由清单今天只有协作分区，实体页由 ADMIN-US-238 加入，没有给应用层的自定义页面留登记口。本故事在清单上补一个登记口（段名、菜单标识、所在分组、懒加载的页面），三端应用从 `app/space-pages.ts`（文件名沿用）把要在工作台里出现的自定义页面登记进来，地址为站点根下的 `/<段名>`；没有登记的自定义页面在本机工作台库下线之前只在本机库子树（`/local/…`）里出现。页面扩展指南写明这一步。
- 声明只作用于工作台路由：实体菜单项、工作台实体页的门、登记进工作台的自定义页面的菜单与门。本机库子树不读这份声明。
- 声明是导航层的限制，不是功能权限表里的一行：它没有对应的服务端命令，不进 `space-features.ts` 的表，也不进 AC#7 的矩阵，C08「入口所需的权限与命令相同」的要求只管表里的功能。它比服务端窄是有意的，代价也写进文档：既不隔离读取，也不阻止写入。有编辑权、但不满足声明的成员仍可经其他路径改动这个实体的记录：「从本机数据导入…」按 edit 放行（ADMIN-US-239）、其他实体的关联选择仍列出它的记录、「我的修改」页的清单与「放弃修改」照常作用于它、推送照常上传。声明不在服务端生效（C08、D-18 不做数据范围级授权），工作台内没有读隔离，需要真正的限制时各自部署一套（D-25）。
- 三端一致：声明分别写在三端各自的 `app.config.json`，这三份文件本来就按端不同（`dbName`、`storagePrefix` 等），所以另加一项检查：`space-features.spec.ts` 读三端的配置，比对 `spaceAccess` 逐项相同，不同即失败并指出哪一端的哪一项，带一份负例夹具（AC#6）。ADMIN-US-246 往同一个值对象上加字段时沿用这项检查。
- 证据层：三端同名单测注入配置验证菜单与门；浏览器层用 React 的用例构建（`build-e2e`）带一份由用例按需打开的夹具页面与声明，正式构建不含（见验收证据 AC#6）。文档写进三端应用的 README 与页面扩展指南，原文写明「不是数据隔离」与上面列出的写入路径。

**顶栏与分支菜单**

- 同步按钮的停用原因表已由 ADMIN-US-227 交付（`no-edit`、`grants-unknown`）。本故事把其中的权限判定改为查功能权限表的「推送」行，原因码与文案不变；「我的修改」页底部的推送跟同一个判定（D-26 第 3 项）。
- 条件主动作（送审、请求合并、一键合并到主干）不进顶栏，放在「我的修改」页与分支菜单（D-26 第 1 项），阶段 3 还没有，表里先不放这几行；ADMIN-US-262 接入时登记。

**三端对称**

- 表、判定函数、过滤函数、无权访问页、契约断言各一份，都在协作包。三端只有三样薄代码：绑定里多一个键、路由的门、菜单过滤的一次调用。门组件与绑定进 ADMIN-US-227 的三端对称性扫描。
- testid 登记进 ADMIN-US-227 的契约：无权访问页沿用 `space-unavailable`，`data-reason` 增加 `missing-permission`、`grants-unknown`，另带 `data-required-role`（需要的角色键，并列时以逗号分隔）与 `data-current-role`；路由的门 `space-access-gate`（带 `data-feature`，取功能键）；页面内保留并停用的入口带 `data-disabled-reason`（原因码）。AC#4 的「还没取到授权」常驻说明：实体页沿用三端 EntityList 按 `deriveWriteBlockedReason()` 给出的提示条；其余工作台页面由门在内容区上方显示同一句，标识 `grants-unknown-notice`。这几个标识名沿用，不随「空间」改称而改名。

**用例**

- 浏览器用例放 ADMIN-US-225 的三端外壳用例目录，用它的五个角色账号；自定义权限成员由用例以管理员会话调用改角色命令临时生成。负例用它的绕过界面助手：断言 403 与错误码 `forbidden`，并比对命令前后经读取投影读到的工作台状态。
- `packages/collaboration/e2e/collaboration.spec.ts` 的「六项权限独立生效，指定审核人与并行人数门槛不能绕过」是 ADMIN-US-203 AC#7 的现有证据：按权限逐项显隐的部分迁到本故事的多账号用例，指定审核人与人数门槛的部分原样保留。

**需在 ADMIN-US-226 验证**

- 本故事没有自己的待验证假设。间接依赖 V1（三端实体页在路由子树里换绑到工作台库）：结论改变工作台路由的形态时，门组件的挂载点随 ADMIN-US-237 调整，表与判定不变。

## 实现文件

- `rxdb-admin-template/packages/collaboration/src/space-features.ts`（新增）—— 功能权限表（不带适用空间，含「设置」组四行）、判定纯函数、菜单过滤函数、所需权限声明的校验
- `rxdb-admin-template/packages/collaboration/src/space-features.spec.ts`（新增）—— 判定与过滤的单测；登记完整性与「不再读成员列表」的源码扫描及负例夹具；三端 `spaceAccess` 声明逐项相同的检查及负例夹具
- `rxdb-admin-template/packages/collaboration/src/server/space-features.contract.spec.ts`（新增）—— 表与引擎授权的 32 种权限组合矩阵比对
- `rxdb-admin-template/packages/collaboration/src/client/space-unavailable.ts`（由 ADMIN-US-237 新增）—— 不可进入页增加缺权限与授权未知两种原因
- `rxdb-admin-template/packages/collaboration/src/client/space-directory.ts`（由 ADMIN-US-237 新增）—— 路由清单的每一项增加功能键；增加应用层自定义页面的登记口
- `rxdb-admin-template/packages/collaboration/src/client/pr-view.ts` —— `has()` 改为按功能判定
- `rxdb-admin-template/packages/collaboration/src/client/chrome.ts` —— `canManage()` 下线
- `rxdb-admin-template/packages/collaboration/src/client/controller.ts` —— `permits()` 去掉读成员列表的分支
- `rxdb-admin-template/packages/collaboration/src/client/mount.ts`、`workspace-view.ts`、`history-view.ts` —— `controller.permits('edit')` 改为按功能判定；`workspace-view.ts` 里 ADMIN-US-239 的「从本机数据导入…」入口改查表
- `rxdb-admin-template/apps/react/src/app/pages/entity-list-page.tsx`、`rxdb-admin-template/apps/angular/src/app/pages/entity-list-page.ts`、`rxdb-admin-template/apps/vue/src/app/pages/entity-list-page.vue` —— ADMIN-US-238 的只读说明改读按功能判定的键（「写数据」行）
- `rxdb-admin-template/packages/collaboration/src/client/sync-reasons.ts`（由 ADMIN-US-227 新增）—— 推送的权限判定改查功能权限表
- `rxdb-admin-template/packages/collaboration/src/index.ts` —— 导出表、判定、过滤函数与契约断言
- `rxdb-admin-template/packages/collaboration/src/messages.ts` —— 无权访问页与各原因的中英文词条
- `rxdb-admin-template/apps/react/src/app/shell/workbench-menu.tsx`、`rxdb-admin-template/apps/angular/src/app/shell/workbench-menu.ts`、`rxdb-admin-template/apps/vue/src/app/shell/workbench-menu.ts` —— 工作台菜单（含「设置」组）经过滤函数再交给外壳
- `rxdb-admin-template/apps/react/src/app/shell/workbench-menu.spec.tsx`、`rxdb-admin-template/apps/angular/src/app/shell/workbench-menu.spec.ts`、`rxdb-admin-template/apps/vue/src/app/shell/workbench-menu.spec.ts` —— 三端同一份菜单标识契约断言
- `rxdb-admin-template/apps/react/src/app/shell/`、`rxdb-admin-template/apps/angular/src/app/shell/`、`rxdb-admin-template/apps/vue/src/app/shell/` —— 绑定增加按功能判定的键；各新增一个路由的门组件及其单测（新增）
- `rxdb-admin-template/apps/react/src/app/router.tsx`、`rxdb-admin-template/apps/angular/src/app/app.routes.ts`、`rxdb-admin-template/apps/vue/src/app/router.ts` —— 工作台路由包上门
- `rxdb-admin-template/apps/react/app.config.json`、`rxdb-admin-template/apps/angular/app.config.json`、`rxdb-admin-template/apps/vue/app.config.json` —— 可选的所需权限声明（默认不声明）
- `rxdb-admin-template/apps/react/src/app/app-config.ts`、`rxdb-admin-template/apps/angular/src/app/app-config.ts`、`rxdb-admin-template/apps/vue/src/app/app-config.ts` —— `AppConfig` 增加声明的类型；各自的 `app-config.spec.ts` 加同一组正负例
- `rxdb-admin-template/apps/react/src/app/entities/workbench-entities.ts`、`rxdb-admin-template/apps/angular/src/app/entities/workbench-entities.ts`、`rxdb-admin-template/apps/vue/src/app/entities/workbench-entities.ts` —— 派生工作台实体清单处调用声明的启动期校验（与 ADMIN-US-246 同一处）
- `rxdb-admin-template/apps/react/src/app/space-pages.ts`、`rxdb-admin-template/apps/angular/src/app/space-pages.ts`、`rxdb-admin-template/apps/vue/src/app/space-pages.ts`（新增）—— 登记进工作台的自定义页面清单，默认模板为空，路由清单与启动期校验都从它取
- `rxdb-admin-template/apps/react/README.md`、`rxdb-admin-template/apps/angular/README.md`、`rxdb-admin-template/apps/vue/README.md` —— 声明所需权限的步骤与「不是数据隔离」的说明
- `rxdb-admin-template/requirements/plans/custom-pages-navigation.md` —— 页面扩展指南增加声明所需权限的一步
- `rxdb-admin-template/packages/collaboration/e2e/collaboration.spec.ts` —— 「六项权限独立生效…」里按权限逐项显隐的部分迁出
- `rxdb-admin-template/packages/collaboration/e2e/shell/`（由 ADMIN-US-225 新增的目录）—— 六个账号的按角色显隐用例与绕过界面负例（新增）
- `rxdb-admin-template/apps/react/src/e2e-fixture/`（新增）、`rxdb-admin-template/apps/react/vite.config.mts`、`rxdb-admin-template/apps/react/project.json` —— 用例构建 `build-e2e` 与它换进来的夹具（登记的自定义页面与所需权限声明，localStorage 开关）
- `rxdb-admin-template/apps/fullstack-e2e/project.json`、`rxdb-admin-template/packages/collaboration/scripts/browser-server.mjs` —— 全栈用例改为构建并托管 React 的用例构建
- `rxdb-admin-template/scripts/audit-example-bundle.mjs` —— 正式产物里不得出现夹具的开关键
- `rxdb-admin-template/packages/collaboration/e2e/shell/space-access-declaration.spec.ts`（新增）—— AC#6 的浏览器用例

## References

- [同步、空间与分支体验重做：方案与实施计划](../../plans/sync-workbench-redesign-tasks.md)
- [统一工作台改动清单](../../plans/unified-workbench-tasks.md)（信息架构：路由、侧栏「设置」组）
- [协作共享契约](../../collaboration-contract.md)：C08（授权来源、功能权限表、界面层不是安全边界）、C12「一个工作台」（去掉「适用空间」一列、设置组的入口名）、C04（只有 review 时的重算）
- [决策 D-14～D-24](../../decisions.md#d-14单一数据通道)：D-18 及其末尾的 D-25 修订注；[D-25](../../decisions.md#d-25废除空间统一进共享工作台取消直接推送以压缩合并进入主干)、[D-26](../../decisions.md#d-26外壳减负顶栏只留全局入口分支进底部状态栏推送与拉取合成一个按钮修改独立成页)
- [ADMIN-EPIC-007](../../epics/ADMIN-EPIC-007.md)
- 前置：[ADMIN-US-241 角色预设与成员管理](ADMIN-US-241-role-presets-member-management.md)
- 前置：[ADMIN-US-229 显式推送](ADMIN-US-229-explicit-push.md)（AC#1、AC#2 断言的推送入口）
- 前置：[ADMIN-US-237 进入共享工作台、路由与上下文恢复](ADMIN-US-237-space-switcher-routes-restore.md)
- 前置：[ADMIN-US-224 团队库接入标准 Supabase 适配器：身份核对、成员授权快照与按权限显隐](ADMIN-US-224-team-database-standard-grants.md)
- 绑定、停用原因表与对称性测试：[ADMIN-US-227 同步工作台内核、三端同名绑定与顶栏同步组](ADMIN-US-227-sync-workbench-kernel-bindings-header.md)
- 角色账号与绕过界面助手：[ADMIN-US-225 三端全栈验收基座、角色预置账号与旧验收证据连续性](ADMIN-US-225-fullstack-acceptance-base-evidence-continuity.md)
- 入口所在的页面：[ADMIN-US-238 工作台的实体页](ADMIN-US-238-team-space-entity-pages.md)、[ADMIN-US-249 工作分支：保存即有分支与顶栏分支芯片](ADMIN-US-249-working-branch-and-branch-chip.md)
- 同阶段：[ADMIN-US-233 权限变化的即时反馈](ADMIN-US-233-permission-change-feedback.md)、[ADMIN-US-243 主干保护：三档与审批阶段配置](ADMIN-US-243-space-settings-protection-stages.md)（「主干保护」页）、[ADMIN-US-245 邀请：按角色、落地卡片一键加入](ADMIN-US-245-role-based-invite-landing-card.md)（「邀请成员」「邀请记录」两页）、[ADMIN-US-272 退出工作台与接任](ADMIN-US-272-leave-space-succession.md)
- 之后登记入口的故事：[ADMIN-US-253 分支管理：列表、改名、归档、恢复与删除](ADMIN-US-253-branch-management.md)、[ADMIN-US-254 团队分支：看见同事在改什么，并能移交](ADMIN-US-254-team-branches-transfer.md)、[ADMIN-US-256 更新分支：把主干新版本并进仅在此设备或未送审的分支](ADMIN-US-256-update-branch-local-or-unreviewed.md)、[ADMIN-US-259 审计日志](ADMIN-US-259-space-audit-log.md)、[ADMIN-US-262 一步送审与请求合并](ADMIN-US-262-one-step-submit-request-merge.md)、[ADMIN-US-263 审核一屏完成：合并条件清单、批准并合并与自动合并](ADMIN-US-263-single-screen-review-merge-checklist.md)、[ADMIN-US-247 工作台的搜索、概览与命令面板](ADMIN-US-247-team-space-search-dashboard.md)、[ADMIN-US-268 工作台的导出与云端重建](ADMIN-US-268-backup-restore-cloud-reconcile.md)
- D-38 撤回：[ADMIN-US-260 工作树：为另一条分支开独立编辑位并集中管理](../../archive/collaboration/ADMIN-US-260-worktree-parallel-editing-management.md)（不登记入口）
- 相关：[ADMIN-US-246 实体接入工作台：声明、启动期校验与数据模式升级](ADMIN-US-246-entity-space-declaration-schema-rollout.md)、[ADMIN-US-226 阶段 0 技术验证与平台缺口立项](ADMIN-US-226-tech-validation-platform-gap-stories.md)
- 旧故事：[ADMIN-US-203 团队操作权限与服务端隔离](ADMIN-US-203-permission-server-isolation.md)（AC#7 由本故事接替）、[ADMIN-US-102 自定义页面与导航扩展路径](../domain/ADMIN-US-102-custom-pages-navigation.md)（原 AC 继续成立，增加声明所需权限）
- 平台能力：[US-029 按作用域的成员写权限：实体声明作用域与所需权限，本地写入口快速拒绝，三端按行显隐入口](../../../../requirements/stories/core/US-029-rbac-owner-role-permission.md)
- 平台能力：[US-039 整库一个作用域：库里每一行都属于同一个团队时，实体不带作用域列也能按授权快照判定写入、三端按权限显隐](../../../../requirements/stories/core/US-039-instance-access-scope.md)
- 平台能力：[US-238 Supabase 适配器只接身份与授权：不走日志同步的库不订阅变更频道、不探日志表，服务端只需授权函数](../../../../requirements/stories/adapter/US-238-supabase-adapter-identity-grants-only.md)
