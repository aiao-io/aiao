---
id: ADMIN-US-241
title: 角色预设与成员管理
status: Done
priority: High
epic: ADMIN-EPIC-007
created: 2026-11-29
updated: 2026-12-06
tags: [admin, permission, role, membership, collaboration]
dependsOn: [ADMIN-US-203, ADMIN-US-225, ADMIN-US-227, ADMIN-US-237]
capabilities: []
---

# 用户故事：角色预设与成员管理

## 作为/我想要/以便

**作为** 工作台的管理员
**我想要** 在「成员与权限」里给每名成员选一个角色，改角色和移除成员之前先看清后果
**以便** 授权不靠逐人勾六项权限，不会误伤进行中的审核，成员也说得清自己能做什么

## 背景

- **D-29 改写（2026-12-06）**：不改 AC 与状态，只改两处说明。其一，六项俱全不变式的读法定案：[D-29](../../decisions.md#d-29多标签页写入待确认请求与本机库下线按-git-的做法收口) 第 5 项与 [C13](../../collaboration-contract.md#全权管理员)「全权管理员」按 GitHub 不允许移除或降级组织最后一名所有者的做法，只拦从有到无；升级前就没有六项俱全成员的工作台不因这一条拒绝成员命令，由部署方以可信操作修复，不自动提权。子集约束（不能调整权限比自己多的成员）不在 D-29 之内，仍待产品负责人确认。其二，AC#5 的并发保证改引用服务端可控事务交错的集成用例，不再靠浏览器用例的先后执行（见验收证据的保留说明与技术笔记「服务端」一节）。
- **D-25、D-26 改写（2026-12-01）**：一个部署只有一个共享工作台，没有空间与空间切换器（[D-25](../../decisions.md#d-25废除空间统一进共享工作台取消直接推送以压缩合并进入主干)、[C12](../../collaboration-contract.md#c12统一工作台主干写入与压缩合并)「一个工作台」）。本故事的成员页改为侧栏「设置」组的「成员与权限」（`/members`），只对持有 manage 的成员显示；我的角色改在账号菜单里显示，读工作台本机库的授权快照（[D-26](../../decisions.md#d-26外壳减负顶栏只留全局入口分支进底部状态栏推送与拉取合成一个按钮修改独立成页) 第 2 项），切换器里各空间的角色随切换器取消；归档期间的角色调整与跨空间的成员身份随空间取消。五个角色预设、六项权限、两条服务端约束、确认框的后果与并发规则不变。处置见[改动清单](../../plans/unified-workbench-tasks.md)。
- 交付阶段：阶段 3，顺序与出口见[计划](../../plans/sync-workbench-redesign-tasks.md#分阶段交付)；归属 [ADMIN-EPIC-007](../../epics/ADMIN-EPIC-007.md)。同阶段的分工：本故事管管理员一侧「怎么改」；[ADMIN-US-233](ADMIN-US-233-permission-change-feedback.md) 管被改的人当下看到什么；[ADMIN-US-242](ADMIN-US-242-role-based-visibility.md) 管每个角色看到哪些菜单、页面与入口；[ADMIN-US-245](ADMIN-US-245-role-based-invite-landing-card.md) 管邀请按角色发出。
- 承接的旧验收：ADMIN-US-203 AC#1（界面呈现）。六项权限独立生效、可叠加、互不隐式授予的服务端语义保留；界面由六列复选框改为角色。旧故事保持 Done 留档，本故事交付时在该 AC 旁注明接替关系。
- 现状（界面）：成员表在协作页的「成员与权限」分区（`rxdb-admin-template/packages/collaboration/src/client/admin-view.ts` 的 `membersTable()`），每名成员一行邮箱加六列权限复选框，逐行点「保存权限」；界面上没有角色名，也没有任何一处告诉管理员这次改动会带来什么。预置账号的权限组合手写在 `rxdb-admin-template/scripts/dev/accounts.mjs`，与服务端没有共用的定义。
- 现状（服务端）：改权限与移除都是 `member` 命令（`rxdb-admin-template/packages/collaboration/src/server/membership.ts`）。操作者须持有 manage；新权限集合不得超出操作者自己的；有效成员必须含 read；不能让工作台失去最后一名持有 manage 的成员；命令带预期代次，过期即拒。成员、邀请与策略命令对治理行加排他锁（同目录的 `scope.ts`），两条并发的命令按服务端事务先后裁决。它有两个漏洞：只校验新集合不超出操作者，所以持有 manage、没有 merge 的自定义成员可以把唯一的全权管理员降为编辑者；「最后一名管理员」只按持有 manage 计，所以这时工作台里仍「有管理员」，却再也没有人能授予 merge 与 review，主干永久无人能合并，只能由部署方直接改库补救。本故事按 C08 与 D-18 收紧这两处，其余不放宽。
- 两个今天没有人告诉管理员的后果。其一：每条 `member` 命令都让该成员的授权代次加一，而批准只在代次未变时有效（`rxdb-admin-template/packages/collaboration/src/approval.ts` 的 `validApproval()`），所以他已有的批准全部失效，新旧角色都有审核权时也一样，原样再保存一次同样如此。其二：审批阶段的指定审核人名单不随成员权限变化，被降掉审核权的人仍留在名单里，该阶段可能因此没有人能批准。
- 规则来源：五个角色与六项权限的对应、授权来源、「界面层不是安全边界」，以及不能调整或移除权限不是自己子集的成员、不让工作台从有六项俱全的有效成员变成没有这两条服务端约束，见[共享契约的下一版规则](../../collaboration-contract.md#下一版规则) C08（「空间」读作工作台，授权来源与入口名按 C12「一个工作台」）；六项俱全不变式的读法由 D-29 第 5 项与 [C13](../../collaboration-contract.md#全权管理员)「全权管理员」定案，子集约束按推荐写成，待产品负责人确认；任何角色调整都使该成员已有的批准失效见 C05 的修订第 ⑤ 项，按现行服务端行为写成，待产品负责人确认（备选是只在失去审核权时失效）；「名下」与「进行中的分支」的口径见 C09；方向见[决策](../../decisions.md#d-14单一数据通道) D-18。角色常量由 [ADMIN-US-227](ADMIN-US-227-sync-workbench-kernel-bindings-header.md) 在阶段 1 交付，本故事让成员页、服务端、种子与夹具都引用它。

## 范围边界

### In Scope

- 「成员与权限」页（侧栏「设置」组，`/members`）的成员表：每名成员一行，一个角色下拉，五个角色各带一句说明；「自定义…」里保留六项权限
- 权限组合不等于任何角色的成员显示为「自定义」，可以展开查看与修改
- 改角色：保存前的确认写明这次改动适用的后果；保存后服务端从下一条命令起按新权限裁决，其他管理员与被改成员的页面不刷新即反映
- 移除成员：确认写明后果，并列出其名下进行中的分支数与进行中的变更请求数
- 做不了的操作保留入口并写明原因：超出自己权限的角色、权限比自己多的成员、工作台里最后一名六项俱全的管理员、离线
- 服务端收紧两条约束：不能调整或移除权限不是自己子集的成员；会使工作台从「有六项俱全的有效成员」变成「没有」的成员命令一律拒绝，只拦从有到无（D-29 第 5 项；替换按持有 manage 计的「最后一名管理员」）
- 另一名管理员先改了同一成员时不覆盖，提示并显示最新角色
- 账号菜单显示我的角色，读工作台本机库的授权快照
- 角色常量只有一处定义：成员页、服务端的初始管理员与命令校验、开发种子、E2E 角色夹具共用
- 审计记下变更前与变更后的权限集合

### Out of Scope

- 角色表、全局角色：服务端授权模型不变（C08），不在本轮
- 实体级、行级、字段级权限：不在本轮；工作台内没有读隔离，需要隔离数据的组织各自部署一套（D-25）
- 「邀请成员」「邀请记录」两页按角色呈现、受邀人的默认角色（[ADMIN-US-245](ADMIN-US-245-role-based-invite-landing-card.md)）；245 交付前邀请仍按六项权限勾选
- 被调整成员一侧的即时反馈、「需要处理」条目与角色变更通知（[ADMIN-US-233](ADMIN-US-233-permission-change-feedback.md)）
- 各角色看到哪些菜单、路由与入口，非管理员直达成员页地址时的无权访问页（[ADMIN-US-242](ADMIN-US-242-role-based-visibility.md)）
- 空间切换器里各空间的角色显示：D-25 取消，没有切换器；我的角色只在账号菜单显示（本故事）
- 审批阶段与主干保护的配置（[ADMIN-US-243](ADMIN-US-243-space-settings-protection-stages.md)）；本故事只在改角色与移除时提示受影响的阶段
- 成员主动退出工作台、唯一的管理员退出前的接任（[ADMIN-US-272](ADMIN-US-272-leave-space-succession.md)）；成员表里自己那一行不提供移除
- 归档期间的角色调整与移除：D-25 取消，工作台不提供归档（ADMIN-US-271 不交付）
- 被移出成员名下分支的移交、移出后给管理员的遗留通知（[ADMIN-US-254](ADMIN-US-254-team-branches-transfer.md)）；本故事只列出数量。阶段 3～4 这些分支保持原状、没有移交手段，确认框如实写明「变更请求可以关闭，分支移交随后提供」，计划「分阶段与过渡」登记为接受，254 交付时改写这一句
- 改角色或移除的结果不确定时的需要处理条目（[ADMIN-US-232](ADMIN-US-232-needs-attention-divergence-uncertain-session.md)）
- 审计条目的可读呈现与筛选（[ADMIN-US-259](ADMIN-US-259-space-audit-log.md)）

## 验收标准

| #   | 前置条件                                                                                                                                                                                                 | 操作                                                                                                                                                                     | 预期结果                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | 状态 |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---- |
| 1   | 管理员已进入工作台，工作台里有 ADMIN-US-225 预置的五个角色账号；分在线、打开后断网、离线冷启动三个场景                                                                                                   | 从侧栏「设置」组打开「成员与权限」（`/members`）                                                                                                                         | 在线：每名成员一行，显示邮箱与角色下拉，五个账号分别显示为管理员、合并者、编辑者、审核者、只读成员，自己那行标「你」；下拉里五个角色各带一句说明，另有「自定义…」；页面上没有六列权限复选框；没有改动的行「保存」不可用。打开后断网：名单仍在，下拉、保存与移除都保留、可聚焦并读出离线的原因，不排队任何修改，恢复联网后不刷新即可用。离线冷启动：页面写明成员与权限需要联网，不显示名单，恢复联网后不刷新即载入名单                                                                                                                                                                                        | ✅   |
| 2   | 某成员的权限组合不等于任何角色：查看、评论、合并权                                                                                                                                                       | 查看该行；展开「自定义…」，补勾编辑与审核后保存                                                                                                                          | 该行显示「自定义」；展开后六项权限的勾选与实际一致，查看恒为勾选且不能取消；保存后组合等于合并者，该行显示「合并者」，其他成员的角色不变                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | ✅   |
| 3   | 分两个场景：编辑者乙在线，正在工作台的页面上；工作台里有两名管理员，其中一名要调整自己                                                                                                                   | 第一场景管理员把乙改为只读成员，在确认框里确认；第二场景管理员把自己改为编辑者并确认                                                                                     | 第一场景：确认框写明乙将不能编辑与推送、乙设备上未推送的修改会保留；保存后成员表里乙为只读成员；乙不刷新，账号菜单里的角色变为只读成员；乙以原会话直接调用推送被服务端拒绝；审计新增一条，含操作者、乙、原角色与新角色。第二场景：确认框写明保存后将不能再管理成员与主干保护；保存后页面不再显示成员表，侧栏的「设置」组（成员与权限、邀请成员、邀请记录、主干保护）整组消失，账号菜单里的角色变为编辑者                                                                                                                                                                                                     | ✅   |
| 4   | 主干保护为多级审批：阶段「复核」指定丙与另一名合并者戊为审核人、所需 1 人；合并者丙已批准一条进行中的变更请求                                                                                            | 管理员把丙改为编辑者；之后再改回合并者                                                                                                                                   | 确认框另外写明两点：丙已有的批准会失效；丙是阶段「复核」的指定审核人，改后该阶段还剩 1 名合格审核者。保存后该变更请求的阶段进度不再计入丙的批准，合并被拒；改回合并者后原批准不恢复，丙重新批准才计入                                                                                                                                                                                                                                                                                                                                                                                                        | ✅   |
| 5   | 分三个场景：工作台里有唯一的管理员甲、一名合并者与一名自定义成员丙（查看、编辑、评论、审核与成员管理，没有合并权）；工作台里恰有两名管理员；两名管理员（或同一名管理员的两个标签页）同时打开了同一名成员 | 第一场景丙给他人选合并者或管理员、查看甲与合并者那两行，甲打开自己那一行；第二场景两人同时把对方改为编辑者，剩下的那名管理员再把自己降级；第三场景两边先后保存不同的角色 | 第一场景：丙的下拉里合并者与管理员保留但不可选，写明不能授予自己没有的权限；甲与合并者那两行的角色下拉与「移除成员」停用，写明不能调整权限比自己多的成员；甲自己那行的角色下拉停用，写明工作台至少要保留一名六项权限俱全的管理员，丙持有成员管理也不算。第二场景：两条里只有先到的成功；剩下的那名管理员自己那行同样停用，写明要先把另一名成员设为管理员。第三场景：后保存的一方被拒，提示已被修改，该行显示最新角色，不覆盖。去掉界面限制后直接调用，服务端都拒绝、成员数据与审计没有变化，至少包括：丙把甲降为编辑者、丙调整或移除合并者、甲把自己降为编辑者或移除自己、第二场景剩下的管理员降级或移除自己 | ✅   |
| 6   | 成员丁是合并者，名下有 2 条进行中的分支（尚未合并，其中 1 条有进行中的变更请求）和 1 条已合并的分支；多级审批的阶段「复核」指定丁与合并者戊为审核人、所需 1 人                                           | 管理员点「移除成员」并确认                                                                                                                                               | 确认框写明：丁将失去工作台的全部权限，账号仍可登录；丁已有的批准会失效；丁是阶段「复核」的指定审核人，移除后该阶段还剩 1 名合格审核者；丁设备上未推送的修改不会上传，锁定保留在他的设备上；名下 2 条进行中的分支与 1 条进行中的变更请求不会自动处置：变更请求可以由有合并权的成员在变更请求页关闭；分支保持原状、内容不丢，分支移交随后提供；已合并的那条不计入。确认后丁从成员表消失，这些分支与变更请求仍在；丁以原会话调用工作台的任何命令都被拒，读取投影返回空；审计新增一条                                                                                                                            | ✅   |
| 7   | 编辑者与合并者各有一个有效会话，都不持有成员管理                                                                                                                                                         | 查看侧栏；绕过界面直接调用改角色与移除成员，包括把自己改成管理员                                                                                                         | 侧栏没有「设置」组，也就没有其中的「成员与权限」；每条命令都被服务端以无权限拒绝，各成员的角色与审计没有变化                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | ✅   |
| 8   | 角色常量及其五处使用：成员页的角色下拉与可否授予的判断、服务端的初始管理员、服务端对改角色与邀请「不得超出操作者权限」的校验、开发种子、E2E 角色夹具                                                     | 运行一致性测试及其负例夹具                                                                                                                                               | 五处都取自同一个导出，权限组合逐项相同，界面判为不可授予的组合恰好是服务端拒绝的组合；在其中任何一处另写一份权限组合或另写一份判断的夹具被判失败并指出位置                                                                                                                                                                                                                                                                                                                                                                                                                                                   | ✅   |
| 9   | 三端（Angular / React / Vue）；ADMIN-US-225 预置的角色账号                                                                                                                                               | 运行同一份成员与权限用例，界面语言中文与英文各一遍                                                                                                                       | 结果、文案与 testid 一致，任一端缺入口即失败                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：

- AC#1～AC#7、AC#9：三端全栈用例 `rxdb-admin-template/packages/collaboration/e2e/shell/members.spec.ts`，在 react、angular、vue 及带 `@bilingual` 标签的 `-en` 项目上均通过。复验命令：`pnpm nx run rxdb-admin-template-fullstack-e2e:e2e -- members.spec`。AC#1 对应在线、打开后断网、离线冷启动三条；AC#2 一条；AC#3 两个场景各一条；AC#4 一条；AC#5 三个场景各一条；AC#6、AC#7 各一条；AC#9 为三端同一份用例加英文项目的词条用例。
- AC#8：单测 `rxdb-admin-template/packages/collaboration/src/role-consistency.spec.ts`，在 `packages/collaboration` 下运行 `npx vitest run src/role-consistency.spec.ts`，已实际跑过且通过。界面可否授予与服务端授予校验的一致性、初始管理员取自预设、种子预设与 `roles.ts` 逐项相同，这几项有证据，源码扫描与负例夹具也通过。
- AC#8 ✅：五处都取自同一个导出——开发种子 `scripts/dev/accounts.mjs` 的 `allPermissions`、`rolePresets` 改为取自协作包服务端产物 `packages/collaboration/dist/server/model.js` 的 `permissions` 与 `dist/server/roles.js` 的 `rolePresets`，E2E 夹具 `packages/collaboration/scripts/e2e-fixtures.mjs` 里审核者的权限改为 `rolePresets.reviewer`，容量基准 `workspace-growth-benchmark.mjs` 的成员权限由 `rolePresets.reviewer` 得出；一致性测试的豁免清单删掉这三行（只剩技术验证页的授权桩，归 ADMIN-US-226）。构建次序：`rxdb-admin-template:dev-test` 与 `admin-collaboration:test` 都依赖 `admin-collaboration:build-server`，`dev-stack` 与三端全栈用例本来就依赖它。复验：在 `packages/collaboration` 下 `npx vitest run src/role-consistency.spec.ts`，在产品根下 `node --test scripts/dev/*.spec.mjs`，均通过。
- 保留说明：AC#3 里「以原会话直接调用」用的是建分支命令（需要编辑权）代替推送；AC#5 第二场景「同时互相降级」在浏览器用例里是先后执行，后到的一条在授权处被拒（403）。两处结论都符合预期，但不是字面同一条命令或真并发。AC#5 的并发保证（两条里只有先到的成功，工作台始终留有一名六项俱全的管理员）不由浏览器用例证明，证据要用服务端可控事务交错的集成用例：`src/server/repository.integration.spec.ts` 的「两名全权管理员同时把对方降为编辑者……」，真实 PostgreSQL 上先到的降级停在事务末尾、后到的等在治理行上，按提交后的成员关系裁决而被拒；复验命令在协作包目录运行 `npx vitest run -c vitest.integration.config.mts src/server/repository.integration.spec.ts`（需要 docker）。
- 故事状态：AC 全部 ✅，硬依赖 ADMIN-US-227、ADMIN-US-237 都已 Done，故事 Done。

## 技术笔记

未带前缀的路径相对协作包源码 `rxdb-admin-template/packages/collaboration/src/`；以 `packages/`、`apps/`、`scripts/` 开头的相对产品根 `rxdb-admin-template/`。

**角色常量**

- `roles.ts` 由 ADMIN-US-227 新增，含五个预设与由权限集合反查角色的 `roleOf()`。本故事在它上面补四样：按操作者权限判断一组权限可否授予的纯函数（该组权限是操作者权限的子集）；按操作者权限判断某名成员可否调整或移除的纯函数（该成员当前的权限是操作者权限的子集，判定与「可否授予」同一个子集函数，入参不同）；判断一次成员变动之后工作台里是否仍有六项俱全的有效成员的纯函数（入参是成员清单与这次变动：调整、停用、移除或退出）；五个角色各一句说明的词条键。
- 「可否授予」前后端用同一个函数：成员页用它决定下拉里哪些角色不可选；`server/membership.ts` 里三处内联的子集判断改为调用它：`member` 对新集合、`invite` 对邀请集合、`accept()` 对邀请人当下权限的复核。错误码与文案不变。ADMIN-US-245 的邀请表单判断「超出邀请人权限的角色不可选」时调用同一个函数，不另写。
- 改为引用它的位置：`server/engine.ts` 的 `bootstrap()`（初始管理员今天写的是 `[...permissions]`）；`scripts/dev/accounts.mjs`（今天的 `allPermissions` 与三组成员权限都是手写数组，合并者由 ADMIN-US-225 补上）；`packages/collaboration/scripts/e2e-fixtures.mjs` 的角色夹具（ADMIN-US-225 在这个已有文件里新增的路由，暂从 `accounts.mjs` 取）。
- 种子与夹具是 `.mjs`，从协作包的服务端产物 `packages/collaboration/dist/server/` 取常量：`scripts/dev/prepare.mjs` 的 `collaborationServer()` 已这样动态加载仓储，`dev-stack` 目标已依赖 `admin-collaboration:build-server`。要补的两处：`tsconfig.server.json` 的 `include` 是显式清单，把 `src/roles.ts` 加进去；`accounts.mjs` 被 `dashboard.mjs`、`prepare.mjs` 与 `scripts/dev/*.spec.mjs` 静态导入，产品根 `project.json` 的 `dev-test` 目标今天没有任何依赖，补上 `admin-collaboration:build-server`。`scripts/dev/accounts.spec.mjs` 里用正则对照 `model.ts` 的写法随之删除。
- 一致性测试用源码扫描（做法同 `domain-free.spec.ts`、`messages.spec.ts`）：协作包的 `src/`、`scripts/`、`e2e/`，产品根的 `scripts/dev/` 与三端应用里，不得出现由权限名组成的数组字面量；例外只有 `model.ts` 的权限全集，以及 `*.spec.*`、`*.testing.ts` 里的测试数据。今天会被扫到、本故事一并改为引用常量的：`client/admin-view.ts` 的 `inviteCard()` 默认勾选（read、edit、comment，即编辑者；ADMIN-US-245 交付前邀请仍按六项勾选，只换默认值的来源）、`packages/collaboration/scripts/e2e-fixtures.mjs` 的 `/__fixture` 里审核者的权限、`packages/collaboration/scripts/workspace-growth-benchmark.mjs` 的两处成员权限、`scripts/dev/accounts.mjs` 的四组。`server/pg-workspace.ts` 里的列类型元组不是权限组合，扫描按「数组元素全部是权限名」判定，不误报。
- 不建角色表，成员行不存角色名。角色始终由权限集合反查，服务端继续按六项权限逐命令裁决（C08）。

**服务端：不新增命令，收紧 `member` 的两条约束**

- 子集校验：`member` 命令在现有「新集合不超出操作者」之外，再要求被调整或移除的成员当前的权限是操作者权限的子集，用上文「可否调整」函数；不满足返回 `forbidden`，消息「不能调整权限比自己多的成员」。调整自己不受这一条影响（自己的权限总是自己的子集）。
- 六项俱全不变式：`server/membership.ts` 里按持有 manage 计数的 `managers` 判定（「不能移除最后一名管理员」）换成上文的不变式函数：这条命令让工作台从「有六项俱全的有效成员」变成「没有」时拒绝（`roles.ts` 的 `dropsLastFullMember()`，成员页提前停用用同一个函数），错误码仍是 `state`，消息改为「工作台里至少要保留一名管理员（六项权限俱全）」。只持有 manage 的自定义成员不算。ADMIN-US-272 的退出命令调用同一个函数。
- 不变式的读法已定（[D-29](../../decisions.md#d-29多标签页写入待确认请求与本机库下线按-git-的做法收口) 第 5 项、[C13](../../collaboration-contract.md#全权管理员)「全权管理员」）：只拦「从有到无」，不按「命令之后必须有」去拦，与 GitHub 不允许移除或降级组织最后一名所有者的做法一致。升级前就没有六项俱全成员的存量工作台里，授予任何一项都要授予者本人持有，没人授得出管理员；按「之后必须有」去拦，所有成员命令都会被拒、工作台从此无法调整成员。这样的工作台不因这一条拒绝成员命令，其余授权（不能授予自己没有的权限、不能调整权限比自己多的成员）与最后一名成员不能退出的检查照旧，由部署方以可信操作修复，不自动提权。AC#5 要求服务端拒绝的各场景（丙把甲降级、甲降级或移除自己、剩下的管理员降级或移除自己）都是「本来有、变动后没有」，两种读法在这些场景上结果相同。
- 子集约束（不能调整或移除权限不是自己子集的成员）仍按 C08 待产品负责人确认（计划「待产品负责人确认的决策」的「角色与权限」组）；结论不同时同步改 AC#5 与本节。
- 权限集合按集合处理：`server/input.ts` 今天的 `list(oneOf(...permissions), 6)` 允许重复项，改为拒绝重复（`invalid`）。`member` 与 `invite` 共用这条规则。
- `member` 命令的结果带上变更前的权限集合与启用状态。`execute()` 把命令与结果一并写进审计详情，回执同样保存，审计从此能还原「原角色 → 新角色」；ADMIN-US-233 的角色变更通知与 ADMIN-US-259 的可读呈现都读这同一份前后集合，不另补。
- `member` 命令收紧之后的五条约束与错误码：新集合超出操作者权限 `forbidden`；被调整成员的权限比操作者多 `forbidden`；有效成员缺 read `invalid`；之后不再有六项俱全的有效成员 `state`；代次过期 `stale`。错误码沿用现有四种，不新增。HTTP 层 `forbidden` 对应 403，另外三种对应 409（`server/handler.ts` 的 `statusOf()`）。两名管理员互相降级时，后到的一条在 `authorize()` 处就因操作者已失去 manage 被拒（`forbidden`），不是 `stale`。

**成员表**（`client/admin-view.ts` 的 `membersTable()`、`memberRow()`、`permissionChecks()`）

- 六列复选框换成一个角色下拉加「自定义…」折叠区。折叠区复用 `permissionChecks()`，read 恒选且停用；六项的名称沿用 ADMIN-US-228 改过的 `permissionLabels`：查看、编辑、评论、审核、合并权、成员管理。下拉用 `client/elements.ts` 的 `select()`：它今天的选项只有 `value` 与 `label`，补一个可停用的选项写法；不可选的选项停用并在选项文字里带原因，不从下拉里移除。
- 行内选择只改本行草稿，点「保存」才发命令。草稿与原值按集合比较相同时保存停用：无变化的命令同样让代次加一、使批准失效。
- 确认框的内容不新增服务端读取接口：改角色的各项由已加载的团队页推导，移除时的两个数在打开确认框时现读：
  - 新角色没有 edit：按「这次改动让他失去 edit」判定（原来有、改后没有），固定文案，对方未推送的修改保留（对方那一侧的呈现见 ADMIN-US-233）；只读成员改为审核者这类原本就没有 edit 的改动不写这一行（2026-12-02 拍板）；
  - 该成员当前持有 review：写明已有批准会失效，不区分新角色是否仍有审核权（原因见背景第 5 条）；
  - 该成员当前持有 review、改后没有（含移除）：遍历 `snapshot.policy.stages`，对他今天计入合格审核者的每个阶段（名单为空，或名单里有他）列出阶段名与改后的合格审核者人数（有效、持有 review、在名单内；名单为空则不限名单）；他在名单里时写明他是指定审核人。改后人数少于该阶段所需人数时写明该阶段将没有足够的人能批准，并给出调整审批阶段的入口（ADMIN-US-243 交付前指向本页的审批策略分区，之后指向「主干保护」页 `/protection`）；
  - 改的是自己且新角色没有 manage：写明保存后将不能再管理成员与主干保护；
  - 移除：固定文案写明对方的账号仍可登录、他设备上未推送的修改锁定保留且不会上传（今天 `confirmRemove()` 已有同义的一句）、进行中的变更请求可以由有合并权的成员在变更请求页关闭（`pr_state` 经 `managePr()` 放行 merge）、分支保持原状且内容不丢、分支移交随后提供。阶段 3～4 没有移交（ADMIN-US-254，阶段 5），C09 也不让管理员直接归档或删除别人的分支，所以不写「由管理员处理」；254 交付时把分支这半句改为可移交，与 ADMIN-US-272 退出确认框同批改写，这段空档登记在计划的「分阶段与过渡」；另列名下进行中的分支数与进行中的变更请求数，不用团队页窗口内的列表，窗口之外的会漏。阶段 3 的读法：分支按 `owner_id` 分页读完只读投影 `admin_tasks` 的标识，减去其中已有已合并变更请求的（按 `task_id` 读 `admin_prs` 的状态）；变更请求用读取来源已有的计数接口（`read-source.ts` 的 `count()`）对 `admin_prs` 按 `author_id` 与状态 `draft`、`review` 计数。阶段 3 没有归档、删除、接替与移交，这样读到的就是 C09 的口径；ADMIN-US-256（阶段 4）引入接替之后、254 交付之前，已被接替的原分支仍会计入。ADMIN-US-254 交付后改为 C09 的完整口径：「名下」按来源分支的当前所有者计；进行中的分支是未删除、未归档、未合并、未被接替的分支（含审核中）；进行中的变更请求按其来源分支的当前所有者计。两个数改读 ADMIN-US-253 的分支状态行，由 254 随移交一并修订这段读取。
- 拒绝的呈现：五条约束各有可读文案（「不能授予自己没有的权限」已在 `messages.ts`；「不能移除最后一名管理员」改为「工作台里至少要保留一名管理员（六项权限俱全）」；新增「不能调整权限比自己多的成员」）。界面用 `roles.ts` 的同一组纯函数提前停用：权限比操作者多的成员那一行的角色下拉与「移除成员」停用并写明原因；会让工作台失去最后一名六项俱全成员的选择（含自己那一行降级）停用并写明要先把另一名成员设为管理员。`stale` 时重读成员表，保留用户刚才的选择作为草稿，并提示已被其他管理员修改。
- 结果不确定：改角色与移除都经 `client/controller.ts` 的 `run()` 发出，沿用待确认记录。回执丢失时按 ADMIN-US-232 成为一条不拦任何操作的需要处理条目，联网后自动查一次回执，不自动重发；用户在条目上点重试时沿用原幂等键，已成功的返回原回执，代次已变的按 `stale` 呈现。
- 即时生效：命令成功后同一事务经私有频道广播 `changed`（类别含 `members`，`server/signal.ts`），其他管理员的成员表随 `client/controller.ts` 的 `applySignals()` 重绘；被改成员重读授权快照。
- 离线：成员列表来自在线读取的团队页，不落本机。页面打开之后断网时保留已读到的名单，操作全部停用并写明原因；离线冷启动没有名单，只写明需要联网。两种情形都不排队任何成员命令（C07 的显式边界）。
- 自己那一行不提供「移除成员」，离开工作台走 ADMIN-US-272 的「退出工作台」；自己是工作台里最后一名六项俱全的管理员时（另有只持有 manage 的自定义成员也一样），这一行的角色下拉停用并写明原因。
- 审批策略分区（`policyView()`）暂留在本页，由 ADMIN-US-243 移到「主干保护」页（`/protection`）；邀请表单与邀请记录由 ADMIN-US-245 拆到「邀请成员」「邀请记录」两页，成员页最终只留成员表。

**账号菜单**（`client/account-menu.ts`）

- 账号菜单（`mountAccount()`）从轻量入口 `auth.ts` 导出，首屏就加载，不能引入同步工作台内核。角色行订阅 ADMIN-US-227 在轻量入口新增的位置信号，只读其中工作台的「我的角色」（授权未知时为空）；内核打开工作台库与授权快照变化时写它。只有一个工作台，不再按「本机数据或某个空间」区分位置，也没有切换器读这个信号（C12「一个工作台」）。本故事不改 `auth.ts`。
- 信号里的角色来自工作台本机库的授权快照（C12：账号菜单里的「我的角色」读同一份快照），快照变化时重绘；角色为空时显示「角色未知」。失去查看权时显示无权访问页（ADMIN-US-233），角色行随之不再显示。

**三端对称**

- 成员表、确认框与账号菜单的角色行都是协作包的一份原生 DOM。成员页在站点根的 `/members`（ADMIN-US-237 的路由清单），三端沿用它的分区页宿主，不新增页面组件。
- ADMIN-US-237 交付时菜单项叫「成员」，本故事把菜单项与页面标题改为「成员与权限」，归侧栏「设置」组（只对持有 manage 的成员显示，ADMIN-US-242 的功能权限表）：三端 `apps/*/src/app/i18n/domain-messages.ts` 的菜单词条与协作包里的页面标题同步改。
- testid 登记进 ADMIN-US-227 的契约文档：成员行 `member-row`（沿用 `data-member-id`，加 `data-role`，取 `roles.ts` 的角色键，自定义为 `custom`）；行内 `member-role`（角色下拉）、`member-custom`（自定义折叠区）、`member-save`、`member-remove`；确认框 `member-confirm`，内含 `member-confirm-submit`、`member-confirm-cancel`，每条后果一行 `member-confirm-effect`（带 `data-effect`：`no-edit`、`approvals`、`stage`、`self-manage`、`owned`）；账号菜单的角色行 `account-role`。文案进 `messages.ts`，中文与英文各一份。

**文案与用例**

- 角色说明的建议稿：管理员「管理成员、权限与主干保护，并拥有合并者的全部能力」；合并者「编辑、评论、审核，并能把修改合并到主干」；编辑者「编辑数据、推送自己的分支并送审，可以评论」；审核者「查看与评论，批准或退回修改，不能编辑」；只读成员「只能查看」。
- `client/admin-view.spec.ts` 的「每个成员一行：邮箱（自己另标「你」）与六项权限的勾选…」按新界面重写。`packages/collaboration/e2e/collaboration.spec.ts` 的「六项权限独立生效…」靠管理员反复改同一个账号的权限来覆盖显隐；本故事交付后成员管理的用例改用五个预置账号，按权限逐项显隐的断言归 ADMIN-US-242。AC#2 与 AC#5 第一场景的自定义成员由用例以管理员会话调用改角色命令临时生成（ADMIN-US-225 不预置）。

**已知的服务端行为，本故事不改**

- `public.admin_members` 对全体有查看权的成员可读（迁移 `202611170004_supabase_native.sql`）。隐藏「成员与权限」菜单不等于隐藏成员名单与各人的权限。
- 不依赖平台新能力，没有需要在 ADMIN-US-226 验证的假设。

## 实现文件

- `rxdb-admin-template/packages/collaboration/src/roles.ts`（由 ADMIN-US-227 新增）—— 增加「可否授予」「可否调整」与六项俱全不变式三个纯函数，以及角色说明的词条键
- `rxdb-admin-template/packages/collaboration/src/client/admin-view.ts` —— 成员表改为角色下拉加「自定义…」；改角色与移除的确认框；四种拒绝的呈现；`inviteCard()` 的默认勾选改为取自编辑者常量
- `rxdb-admin-template/packages/collaboration/src/client/admin-view.spec.ts` —— 先写红测试：角色下拉、自定义、无变化不保存、确认框各项后果、`stale` 后保留草稿、权限比自己多的成员行与最后一名六项俱全成员的停用
- `rxdb-admin-template/packages/collaboration/src/client/elements.ts` —— `select()` 支持停用的选项与原因文字
- `rxdb-admin-template/packages/collaboration/src/client/account-menu.ts` —— 订阅位置信号，增加「我的角色」一行
- `rxdb-admin-template/packages/collaboration/src/client/account-menu.spec.ts` —— 角色行随授权快照变化、角色为空时的文案
- `rxdb-admin-template/packages/collaboration/src/server/membership.ts` —— `member` 命令的结果带上变更前的权限集合与启用状态；`member`、`invite`、`accept()` 的子集判断改用「可否授予」函数；`member` 增加对被调整成员的子集校验，`managers` 计数换成六项俱全不变式
- `rxdb-admin-template/packages/collaboration/src/server/input.ts` —— 权限集合拒绝重复项
- `rxdb-admin-template/packages/collaboration/src/server/engine.ts` —— `bootstrap()` 的初始管理员权限取自角色常量
- `rxdb-admin-template/packages/collaboration/src/server/engine.spec.ts` —— 红测试：重复权限被拒、审计带变更前集合、两名管理员互相降级只成一条、改回角色后旧批准不恢复；没有合并权的成员管理者调整或移除管理员与合并者被拒；唯一的六项俱全成员降级或移除自己被拒，另有只持有 manage 的成员时同样被拒
- `rxdb-admin-template/packages/collaboration/src/role-consistency.spec.ts`（新增）—— 五处引用同一导出的一致性测试与源码扫描的负例夹具
- `rxdb-admin-template/packages/collaboration/src/messages.ts` —— 页面、角色说明、确认框与拒绝原因的中英文词条
- `rxdb-admin-template/apps/react/src/app/i18n/domain-messages.ts`、`rxdb-admin-template/apps/angular/src/app/i18n/domain-messages.ts`、`rxdb-admin-template/apps/vue/src/app/i18n/domain-messages.ts` —— 侧栏「设置」组的菜单项改称「成员与权限」
- `rxdb-admin-template/packages/collaboration/tsconfig.server.json` —— `include` 加上 `src/roles.ts`
- `rxdb-admin-template/project.json` —— `dev-test` 目标依赖 `admin-collaboration:build-server`
- `rxdb-admin-template/scripts/dev/accounts.mjs` —— 权限组合改为取自协作包的角色常量
- `rxdb-admin-template/scripts/dev/accounts.spec.mjs` —— 删除正则对照，改为断言取自常量
- `rxdb-admin-template/packages/collaboration/scripts/e2e-fixtures.mjs` —— 角色夹具与 `/__fixture` 里审核者的权限改为取自角色常量
- `rxdb-admin-template/packages/collaboration/scripts/workspace-growth-benchmark.mjs` —— 两处成员权限改为由审核者常量得出（切换时在其上加减 edit）
- `rxdb-admin-template/packages/collaboration/e2e/collaboration.spec.ts` —— 成员管理相关步骤改用角色下拉与预置账号
- `rxdb-admin-template/packages/collaboration/e2e/shell/`（由 ADMIN-US-225 新增的目录）—— 成员与权限的三端用例（新增）：改角色、自定义、移除、并发与绕过界面的负例
- `rxdb-admin-template/packages/collaboration/README.md` —— testid 契约补成员页与账号菜单的角色行

## References

- [同步、空间与分支体验重做：方案与实施计划](../../plans/sync-workbench-redesign-tasks.md)
- [统一工作台改动清单](../../plans/unified-workbench-tasks.md)（信息架构：侧栏「设置」组、账号菜单）
- [协作共享契约](../../collaboration-contract.md)：C08（角色与权限、授权来源、界面层不是安全边界）、C12「一个工作台」（授权来源与入口名）、C05 的修订第 ⑤ 项（任何角色调整使该成员已有批准失效）、C09（「名下」与「进行中的分支」）
- [决策 D-14～D-24](../../decisions.md#d-14单一数据通道)：D-18 及其末尾的 D-25 修订注；[D-25](../../decisions.md#d-25废除空间统一进共享工作台取消直接推送以压缩合并进入主干)、[D-26](../../decisions.md#d-26外壳减负顶栏只留全局入口分支进底部状态栏推送与拉取合成一个按钮修改独立成页)
- [ADMIN-EPIC-007](../../epics/ADMIN-EPIC-007.md)
- 前置：[ADMIN-US-203 团队操作权限与服务端隔离](ADMIN-US-203-permission-server-isolation.md)
- 前置：[ADMIN-US-225 三端全栈验收基座、角色预置账号与旧验收证据连续性](ADMIN-US-225-fullstack-acceptance-base-evidence-continuity.md)
- 前置：[ADMIN-US-237 进入共享工作台、路由与上下文恢复](ADMIN-US-237-space-switcher-routes-restore.md)
- 角色常量与轻量入口的登记点：[ADMIN-US-227 同步工作台内核、三端同名绑定与顶栏同步组](ADMIN-US-227-sync-workbench-kernel-bindings-header.md)
- 同阶段：[ADMIN-US-233 权限变化的即时反馈](ADMIN-US-233-permission-change-feedback.md)、[ADMIN-US-242 按角色显隐：菜单、路由、顶栏与页面入口同一口径](ADMIN-US-242-role-based-visibility.md)、[ADMIN-US-243 主干保护：三档与审批阶段配置](ADMIN-US-243-space-settings-protection-stages.md)、[ADMIN-US-245 邀请：按角色、落地卡片一键加入](ADMIN-US-245-role-based-invite-landing-card.md)、[ADMIN-US-272 退出工作台与接任](ADMIN-US-272-leave-space-succession.md)
- 前序阶段：[ADMIN-US-228 术语一次切换与协作用例迁移](ADMIN-US-228-terminology-switch-e2e-migration.md)（六项权限的列名）、[ADMIN-US-232 需要处理：分叉、结果不确定与会话过期](ADMIN-US-232-needs-attention-divergence-uncertain-session.md)（结果不确定的条目）
- 后续：[ADMIN-US-254 团队分支：看见同事在改什么，并能移交](ADMIN-US-254-team-branches-transfer.md)（移除确认框的数量改为 C09 口径）、[ADMIN-US-259 审计日志](ADMIN-US-259-space-audit-log.md)
- 旧故事：[ADMIN-US-202 团队邀请、成员与工作区选择](ADMIN-US-202-team-membership-workspace.md)（AC#5 的移除成员保留，入口换到新成员表）、[ADMIN-US-209 数据 PR 审核、批准与要求修改](ADMIN-US-209-review-approval.md)（撤权使批准失效）、[ADMIN-US-216 多级审批与可配置合并规则](ADMIN-US-216-multi-level-approval.md)（指定审核人）
