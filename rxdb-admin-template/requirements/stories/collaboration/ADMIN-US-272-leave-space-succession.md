---
id: ADMIN-US-272
title: 退出工作台与接任
status: Done
priority: High
epic: ADMIN-EPIC-007
created: 2026-11-30
updated: 2026-12-06
tags: [admin, workbench, membership, lifecycle, collaboration]
dependsOn: [ADMIN-US-233, ADMIN-US-234, ADMIN-US-241]
capabilities: []
---

# 用户故事：退出工作台与接任

## 作为/我想要/以便

**作为** 工作台的成员，以及工作台里唯一的管理员
**我想要** 不想留在工作台时自己退出，退出前看清此设备上还有什么没推送、名下还有什么没处理；唯一的管理员退出前先把管理交给另一名成员
**以便** 不必找管理员把自己移出，工作台也不会因为管理员离开而再也没人能管

## 背景

- **D-29 改写（2026-12-06）**：不改 AC 与状态，只改退出判定的读法。[D-29](../../decisions.md#d-29多标签页写入待确认请求与本机库下线按-git-的做法收口) 第 5 项与 [C13](../../collaboration-contract.md#全权管理员)「全权管理员」：六项俱全不变式只拦从有到无，与 GitHub 不允许移除或降级组织最后一名所有者的做法一致；下文 C01 修订第 ④ 项原来「退出之后仍至少有一名六项俱全的有效成员」的说法按它读：这次退出使工作台从有变成没有时拒绝，升级前就没有六项俱全成员的工作台不因这一条拒绝退出，最后一名成员不能退出的检查照旧。范围边界与技术笔记「退出命令」「只剩本人一名成员」同步改写。
- **D-25、D-26 改写（2026-12-01）**：标题由「退出空间与接任」改为「退出工作台与接任」。一个部署只有一个共享工作台，没有空间切换器、空间列表与归档（[D-25](../../decisions.md#d-25废除空间统一进共享工作台取消直接推送以压缩合并进入主干)、[C12](../../collaboration-contract.md#c12统一工作台主干写入与压缩合并)「一个工作台」）。本故事接住已取消的 [ADMIN-US-244](../../archive/collaboration/ADMIN-US-244-self-serve-team-space-lifecycle.md) 里主动退出与「退出之后仍至少有一名六项俱全的有效成员」的规定（C01 修订第 ④ 项，C12 把其中的「空间」读作工作台）：成员可以主动退出，退出后不再有六项俱全的有效成员时先指定接任者，服务端按同一条不变式拒绝不先接任的退出；只剩本人一名成员时不能退出，原先「只能归档」的出路随归档取消，改为先邀请一名成员并让他接任。退出的入口从切换器移到账号菜单（[D-26](../../decisions.md#d-26外壳减负顶栏只留全局入口分支进底部状态栏推送与拉取合成一个按钮修改独立成页) 第 2 项的账号下拉）；退出后锁定工作台的本机副本，显示无权访问页并写明此设备保留的未推送项数，账号保持登录。处置见[改动清单](../../plans/unified-workbench-tasks.md)。
- 交付阶段：阶段 3，顺序与出口见[计划](../../plans/sync-workbench-redesign-tasks.md#分阶段交付)；归属 [ADMIN-EPIC-007](../../epics/ADMIN-EPIC-007.md)。本故事不能延后：[ADMIN-US-241](ADMIN-US-241-role-presets-member-management.md) 的成员表不给自己那一行「移除」，退出是成员自行离开工作台的唯一入口。承接的旧验收：无。
- 现状：成员关系只能由持有 manage 的人用 `member` 命令改（协作包 `rxdb-admin-template/packages/collaboration/src/` 下的 `server/membership.ts`，本节其余路径同此前缀），普通成员不能自己离开；`model.ts` 的 `Command` 里没有退出。服务端今天的「最后一名管理员」只按持有 manage 计数，ADMIN-US-241 把它换成六项俱全的不变式。
- 规则来源：契约 C01 修订第 ④ 项（主动退出）、C08「角色与权限」（六项俱全不变式）与「降权、撤权与退出」、C09「状态与转换」里成员离开时的数量口径、C07「待确认请求」，见[共享契约的下一版规则](../../collaboration-contract.md#下一版规则)，由 C12「一个工作台」修订（退出后显示无权访问页、没有回到空间列表与归档）；决策 D-18 及其末尾的 D-25 修订注。

## 范围边界

### In Scope

- 成员退出工作台：入口在账号菜单；退出前写明此设备的未推送修改并可先导出修改清单，写明名下遗留的分支与变更请求；退出后工作台的本机副本锁定保留，显示无权访问页并写明此设备保留的未推送项数；名下有进行中的分支或变更请求时通知管理员，没有时不发通知
- 退出前先核对此设备在工作台的待确认请求，核对不出结果时不退出
- 这次退出会使工作台从「有六项俱全的有效成员」变成「没有」时（例如唯一的管理员，另有只持有成员管理的自定义成员也一样），退出前必须在确认框里指定接任者，接任者被授予管理员角色；服务端按同一条不变式拒绝不先接任的退出，只拦从有到无（C08，D-29 第 5 项与 C13「全权管理员」，接自 ADMIN-US-244 的退出规定）。升级前就没有六项俱全成员的工作台不因这一条拒绝退出，只剩本人一名成员时仍不能退出（下一条）
- 工作台里只剩本人一名成员时不能退出：写明没有可接任的成员，给出先邀请一名成员的入口
- 离线时退出入口停用；结果不确定时按成员投影判定
- 安全负例：绕过界面不先接任的退出

### Out of Scope

- 不退出的管理员交接（把别人设为管理员、把自己降级）：就是改角色，归 [ADMIN-US-241](ADMIN-US-241-role-presets-member-management.md)
- 成员被管理员移出后的界面反馈、锁定工作台的本机副本与无权访问页：[ADMIN-US-233](ADMIN-US-233-permission-change-feedback.md)；主动退出复用同一套处理
- 归档期间的退出、「只能归档」的出路、退出后回到另一个空间或空间列表：D-25 取消，工作台不提供归档（ADMIN-US-271 不交付），也没有其他空间可去
- 自助创建空间：D-25 取消（ADMIN-US-244 不交付），其中退出与接任的规定由本故事接住
- 「此设备上的数据」、未推送修改的导出与本机副本的移除：[ADMIN-US-234](ADMIN-US-234-device-only-content-protection.md)
- 退出或被移出的成员名下分支的移交：[ADMIN-US-254](ADMIN-US-254-team-branches-transfer.md)；本故事只通知管理员数量。阶段 3～4 这些分支保持原状、没有移交手段，退出确认框与通知如实写明「变更请求可以关闭，分支移交随后提供」，计划「分阶段与过渡」登记为接受，254 交付时改写这两处并在通知上加动作
- 通知表的类别与详情两列：[ADMIN-US-233](ADMIN-US-233-permission-change-feedback.md) 的迁移引入；通知进入顶栏铃铛：[ADMIN-US-265](ADMIN-US-265-review-inbox-notifications-presence-in-shell.md)。本故事只增加「成员离开后的遗留」一类及其渲染
- 审计页与事件的可读句式：[ADMIN-US-259](ADMIN-US-259-space-audit-log.md)；本故事只在现有的审计动作标签里补退出的名称
- 个人空间的退出：D-25 取消，没有个人空间（ADMIN-US-266 不交付）

## 验收标准

| #   | 前置条件                                                                                                                                | 操作                                                                                                 | 预期结果                                                                                                                                                                                                                                                                                                                                                                     | 状态 |
| --- | --------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 编辑者乙是工作台的成员：此设备有 2 项未推送修改，名下有 1 条已推送的分支与 1 条进行中的变更请求；乙在同一浏览器另开着一个工作台的标签页 | 乙在账号菜单里点「退出工作台」；另一个标签页的表单有未保存输入时再点一次                             | 确认框写明：此设备的 2 项未推送修改会锁定保留、不会上传，退出后不能再导出，确认前可以导出修改清单；名下 1 条分支与 1 条变更请求不会自动处置：变更请求可以由有合并权的成员在变更请求页关闭，分支保持原状、内容不丢，分支移交随后提供；此浏览器有 2 个标签页开着工作台，确认后都会离开；重新加入需要新的邀请。另一个标签页有未保存输入时，退出被拦下并指出那个标签页，输入不丢 | ✅   |
| 2   | 接上一条，另一个标签页没有未保存输入                                                                                                    | 乙确认退出；其他成员不刷新查看成员表与变更请求上乙此前的批准                                         | 乙的两个标签页都显示无权访问页，写明已退出工作台、此设备保留 2 项未推送修改，不显示任何工作台数据；工作台的本机副本在「此设备上的数据」里标为已锁定并显示 2 项；乙的账号保持登录。其他成员不刷新，成员表里不再有乙，乙此前的批准不再计数。审计有一条乙退出了工作台                                                                                                           | ✅   |
| 3   | 接上一条；工作台有两名管理员；另一名编辑者戊名下没有进行中的分支与变更请求                                                              | 两名管理员查看通知；之后戊退出                                                                       | 每名管理员各收到一条通知，写明乙已退出、名下有 1 条进行中的分支与 1 条进行中的变更请求，变更请求可以在变更请求页关闭，分支保持原状、分支移交随后提供。戊退出后管理员不收到通知，戊的退出在成员表与审计里可查                                                                                                                                                                 | ✅   |
| 4   | 编辑者乙在此设备上对工作台有一次已发出但未收到回执的推送与一条结果未确认的评论；在线                                                    | 乙点「退出工作台」；另做一次：核对回执的过程中断网                                                   | 确认框出现之前，先按原幂等键核对这两条的回执：已被接受的按成功处理，「需要处理」里的条目消失；服务端没有收到的推送，其修改计入确认框里的未推送项数；没有送达的评论在确认框里写明退出后不会再发出。核对不出结果时退出被拦下，写明先联网确认这几条的结果，不发出退出命令                                                                                                       | ✅   |
| 5   | 甲是工作台唯一的管理员（六项俱全），乙是编辑者，丙是持有成员管理、没有合并权的自定义成员；甲名下没有进行中的分支与变更请求              | 甲点「退出工作台」，先不选接任者，再选乙接任管理员并确认                                             | 丙持有成员管理也不算接任，不选接任者不能退出；确认框写明接任者将成为管理员、乙已有的批准会因角色调整失效。选乙并确认后乙成为管理员、甲退出，乙不刷新即出现侧栏「设置」组（成员与权限、邀请成员、邀请记录、主干保护），审计依次有角色调整与退出两条；甲名下没有遗留，乙与丙都不收到成员离开的通知                                                                             | ✅   |
| 6   | 同上；另做一次：甲移出其余成员后，工作台里只剩甲一人                                                                                    | 甲以有效会话绕过界面，不指定接任者直接调用退出；只剩甲一人时点「退出工作台」，再绕过界面直接调用退出 | 绕过界面的退出被服务端拒绝，甲仍是成员、权限不变，成员表与审计都没有变化。只剩甲一人时：确认框写明没有可接任的成员、不能退出，需要先邀请一名成员并让他接任，给出前往「邀请成员」的入口，没有确认按钮，也没有改为归档的出路；直接调用同样被拒，成员表与审计不变                                                                                                               | ✅   |
| 7   | 工作台不提供归档（D-25）；甲是唯一一名六项俱全的管理员，另有编辑者乙与只读成员丁                                                        | 乙、丁各自打开账号菜单查看「退出工作台」，丁确认退出；甲点「退出工作台」查看确认框                   | 每个角色的账号菜单里都有「退出工作台」（有效成员即可，C08 功能权限表），丁照常退出，结果同 AC#2。甲的确认框里只有接任者选择，没有「先恢复空间」「改为归档」一类的说明与入口                                                                                                                                                                                                  | ✅   |
| 8   | 分两个场景：设备离线；在线退出的响应丢失                                                                                                | 离线时查看账号菜单里的「退出工作台」；响应丢失后观察页面                                             | 离线：入口保留、可聚焦但停用，写明需要联网，不留下待确认的请求。响应丢失：不预读回执，重读成员投影，读不到自己的有效成员行即按已退出处理，与 AC#2 的结果相同；仍是成员时写明结果未确认并给出「重试」，重试复用原幂等键                                                                                                                                                       | ✅   |
| 9   | 三端（Angular / React / Vue）；ADMIN-US-225 预置的角色账号                                                                              | 运行同一份用例：退出、跨标签页拦截、待确认请求的核对、接任、只剩一人、各角色的入口与绕过界面的负例   | 结果、文案与 testid 一致，任一端缺入口即失败                                                                                                                                                                                                                                                                                                                                 | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：浏览器层是 `rxdb-admin-template/packages/collaboration/e2e/shell/leave-workbench.spec.ts` 的 9 条用例，按 D-30 只在 React 上验收：`react` 项目全部通过，其中 4 条带 `@bilingual`，在 `react-en` 项目也通过。账号菜单里的「退出工作台」已合入（`client/account-menu.ts` 经轻量入口 `client/leave-workbench-entry.ts` 读内核登记的退出流程，单测 `src/client/account-menu.spec.ts`）。下面先列浏览器证据，再列已有的单测与集成证据。

- 复验命令：
  - 浏览器（仓库根）：`gh workflow run "Admin React e2e" -f specs="e2e/shell/leave-workbench.spec.ts"`，或本机 `pnpm nx run rxdb-admin-template-fullstack-e2e:e2e:react -- e2e/shell/leave-workbench.spec.ts`。
  - 单测（协作包目录）：`npx vitest run --maxWorkers=2 src/server/leave.spec.ts src/client/leave-workbench.spec.ts src/client/space-unavailable.spec.ts src/client/notifications-view.spec.ts src/client/sync-workbench.spec.ts src/client/account-menu.spec.ts src/space-features.spec.ts src/server/space-features.contract.spec.ts`，以及 `npx vitest run --maxWorkers=2 src/client/controller.spec.ts -t 退出工作台`。
  - 集成（真实 Postgres，docker）：`npx vitest run -c vitest.integration.config.mts src/server/leave.integration.spec.ts`。
- AC#1 ✅：「编辑者退出（AC#1、AC#2、AC#3）：……」：乙名下 1 条已推送的分支与 1 条审核中的变更请求、此设备 2 项未推送修改、另开一个标签页；另一个标签页有未保存输入时退出被拦下并按路径指出那个标签页、输入不丢；取消之后确认框逐行写明 2 项锁定保留与导出入口、名下 1 条分支与 1 条变更请求不会自动处置、2 个标签页都会离开、重新加入需要新的邀请。
- AC#2 ✅：同一用例：确认后两个标签页都是「已退出」的无权访问页，写明此设备保留并锁定 2 项，没有分支芯片、同步组与实体表格，账号保持登录；「此设备上的数据」里副本已锁定、2 项；管理员不刷新看到成员表里没有乙，审计有一条退出、不含邮箱。批准不再计数见「审核者批准之后退出（AC#2）：……」：停在变更请求页上的管理员不刷新看到阶段由已满足回到还差 1 人、合并停用并写明缺少有效批准（编辑者没有审核权，这一句由审核者退出核对）。这条用例暴露并修掉了一个缺陷：团队页重读期间按旧成员推导的变更请求详情被缓存下来，阶段仍显示已满足而合并入口已按新成员停用；`client/controller.ts` 在成员、策略类通知的新团队页落地后让详情再过期一次（单测 `src/client/controller.spec.ts` 的「成员变化时，团队页重读期间按旧成员读到的详情在新团队页落地后再过期一次……」）。
- AC#3 ✅：同一用例：两名管理员（合并者临时提升为第二名管理员）都在通知页上各看到一条，写明乙已退出、名下 1 条分支与 1 条变更请求与出路。名下没有进行中工作的成员退出不发通知、成员表与审计可查，见「名下没有进行中的分支与变更请求的只读成员退出（AC#3、AC#7）：……」（用只读成员承担 AC 里的戊：通知只看名下计数，与角色无关；服务端单测「两个数都为 0 时不发」同口径）。
- AC#4 ✅：「退出之前先按原幂等键核对待确认请求（AC#4）：……」：已被接受的推送按成功处理、条目消失，服务端没有收到的推送计入未推送项数，没送达的评论写明退出后不会再发出；核对回执时断网，退出被拦下、写明先联网确认，不发出退出命令。按原幂等键核对由 `src/client/leave-workbench.spec.ts` 的「核对待确认请求……」断言。
- AC#5 ✅：「唯一的管理员退出必须先接任（AC#5、AC#7）：……」：持有成员管理的自定义成员不算接任，不选接任者时确认停用并读出原因、点了不发出；确认框写明接任者成为管理员、已有批准失效；选乙确认后乙不刷新出现「设置」组四项，审计依次是角色调整与退出，乙与丙都不收到成员离开的通知。
- AC#6 ✅：「绕过界面不先接任的退出被拒（AC#6）：……」：直接调用得到 409 `state`，成员、权限、代次与审计数都不变；只剩本人时写明没有可接任的成员、给出前往「邀请成员」的入口、没有确认按钮与归档一类的出路，直接调用同样被拒。
- AC#7 ✅：「每个角色的账号菜单里都有「退出工作台」（AC#7）：……」：五个预设角色的账号菜单里都有这一项、联网时可用、排在「我的角色」之下与「退出账号」之上；只读成员照常退出见 AC#3 那一条；唯一管理员的确认框里没有恢复或归档一类的说明，在 AC#5 那一条核对。
- AC#8 ✅：「离线时账号菜单里的「退出工作台」保留、可聚焦但停用……」与「退出的响应丢失（AC#8）：……」：离线时入口保留、`aria-disabled`、读出需要联网、点了不发请求、没有待确认条目；响应丢失时不读回执、重读成员投影读不到自己即按已退出处理；仍是成员时写明结果未确认并给出「重试」，重试复用原幂等键。
- AC#9 ✅：按 D-30 只在 React 上验收：同一份用例覆盖退出、跨标签页拦截、待确认请求的核对、接任、只剩一人、各角色的入口与绕过界面的负例，在 `react` 项目全部通过、带 `@bilingual` 的 4 条在 `react-en` 也通过。Angular 与 Vue 的补验登记在 future-requirements。
- 服务端：新命令 `leave`，实现在 `server/membership.ts` 的 `leave()`；单测 `src/server/leave.spec.ts` 覆盖成员行停用与广播、名下计数、通知收件人与两数为 0 时不发、批准不再计数、唯一管理员先接任、只剩本人被拒与重复退出；集成 `src/server/leave.integration.spec.ts` 在真实 Postgres 上复验，并核对 Realtime 消息与 RLS 可见范围。

偏差：

- 测试文件的位置：
  - 服务端单测放在新文件 `src/server/leave.spec.ts`，没有并进 `src/server/engine.spec.ts`。
  - 待确认请求的核对（已接受、未收到、查不出三种结果）测在 `src/client/leave-workbench.spec.ts`，因为核对流程在那里。`src/client/controller.spec.ts` 只测退出命令本身与结果判定。
- 三端应用不用改：退出之后的无权访问页由协作包的 `client/mount.ts` 渲染（内核锁定后显示 `space-unavailable`），与被移出走同一条路径，没有新增三端事件。
- 入口经轻量入口 `client/leave-workbench-entry.ts` 登记，做法同 `registerUnpushedExporter`、`registerDeviceDataOpener`。原因是账号菜单在首屏的轻量入口里，不该为这一项加载协作包其余部分。
- 主动退出与被移出的区分：退出前在本机记下「主动退出」（`client/task-ledger.ts` 的 `markLeft()`，重新进入工作台时清掉）。其他标签页收到自己的撤权事件时据此显示「已退出」，而不是「被移出」。
- 名下的计数：在命令事务里按成员计数，结果经可选的 `Workspace.owned` 交给引擎，不把整批任务载入状态。
- 没有新迁移：通知表的类别列没有枚举约束，现有索引够用。
- 新增 testid `leave-confirm-effect`（带 `data-effect`）与 `leave-invite`，已登记进协作包 README 的「退出工作台与接任的标识」。

## 技术笔记

- 待确认的推送所在分支不开着时，回执查到已被接受，本机记录里这条分支的未推送项数只剩推送之后才保存、只在工作树里的那几条：内核每次重算 ↑N 时连同工作树条目数一起记下（本机记录的 `unpushedSaved`，只在有待确认的上传时记），`settleAccepted` 据此改写，退出确认与「此设备上的数据」不再多算（AC#4）。
  未带前缀的路径相对协作包源码 `rxdb-admin-template/packages/collaboration/src/`；以 `rxdb-admin-template/` 开头的是仓库根路径。

- **退出命令**。新命令只要求是有效成员，改成员行，加入 `server/scope.ts` 的 `exclusive`（治理行排他锁），与在途的普通命令按提交顺序裁决；留一条审计，详情不含邮箱。服务端把本人的成员行置为停用并递增代次：已有的批准随之失效（C05），`broadcastOf()` 按现有规则发 `revoked`。退出按 C08 的六项俱全不变式判定（接自 ADMIN-US-244 的 C01 修订第 ④ 项）：这次退出使工作台从有持有全部六项权限的有效成员变成没有时拒绝（只拦从有到无，D-29 第 5 项、C13「全权管理员」；升级前就没有的工作台不因这一条拒绝退出，由部署方以可信操作修复，不自动提权），错误码 `state`，调用 ADMIN-US-241 在 `roles.ts` 里加的同一个不变式函数（241 用它替换了 `member` 命令里按持有 manage 计数的「最后一名管理员」），所以只持有 manage 的自定义成员不能让唯一的管理员免于接任。ADMIN-US-259（阶段 5）交付前，退出的动作名称补进 `client/pr-view.ts` 的 `auditLabels`。
- **接任**。界面用同一个不变式函数决定确认框里是否必须先选接任者；接任者的候选是除本人之外的全部有效成员，选中的人被授予管理员角色。接任不设新命令：界面在退出确认里先发一条 `member` 命令把接任者设为管理员（操作者六项俱全，241 的两条约束都满足），再发退出；两条各自幂等，前一条成功、后一条失败时工作台有两名管理员，提示可重试退出。`member` 命令按现行服务端行为递增接任者的代次，接任者已有的批准随之失效（C05）；确认框沿用 ADMIN-US-241 改角色确认里的同一句说明。
- **只剩本人一名成员**。退出之后没有任何有效成员，服务端按「最后一名成员不能退出」的检查以 `state` 拒绝（与六项俱全不变式是两条检查：存量工作台里没有六项俱全成员时，这条照旧拦下最后一人，C13「全权管理员」）；界面在打开确认框时判出没有可接任的成员（候选是除本人之外的全部有效成员，为空即是），写明不能退出、需要先邀请一名成员（ADMIN-US-245 的「邀请成员」）并让他接任，不提供确认。原规定里「只能归档」的出路随归档取消（D-25，ADMIN-US-271 不交付）；工作台由部署方经可信初始化建立，不随成员退出而删除。
- **退出之前的拦截与核对**，依次：
  1. 查本页的未保存输入（`client/controller.ts` 的 `assertSaved()`），有就拦下并定位到表单。
  2. 经 [ADMIN-US-234](ADMIN-US-234-device-only-content-protection.md) 按账号派生的询问通道问开着工作台的其他标签页，确认框写明标签页数，任一有未保存输入时拦下并指出那个标签页（与 234 移除副本的做法相同）。
  3. 核对此设备在工作台的待确认请求（C07，[ADMIN-US-232](ADMIN-US-232-needs-attention-divergence-uncertain-session.md) 的记录）：退出之后调用者已不是成员，`engine.ts` 的 `receipt()` 对任何重放都要求调用者仍有 read，这些请求将永远无法确认。所以打开确认框之前按原幂等键各查一次回执：已被接受的按成功处理并移除条目；服务端没有收到的，带分支的那些修改仍在本机、计入确认框的未推送项数，不带分支的（评论、审核结论、成员与设置的修改）在确认框里逐条写明退出后不会再发出。任何一条查不出结果（离线、超时）就不打开确认框，写明先联网确认结果。
  4. 确认框里的项数与「导出修改清单」复用 ADMIN-US-234 退出账号确认里的同一份读取与导出（覆盖工作台全部有未推送修改的分支，取各分支的 ↑N；直接推送取消后没有「已上传、尚未进入主干」要扣除，C12）；退出之后副本锁定，按 C08 不能再导出。
- **退出的结果不确定**。退出成功后调用者已不是成员，同一幂等键重发会得到 `forbidden`。客户端对退出的结果不确定按「重读成员投影，读不到自己的有效成员行即已退出」判定，不预读回执（`client/controller.ts` 对 `accept_invite` 已有同类处理）。退出命令因此不写 ADMIN-US-232 的待确认记录。
- **退出后的本机副本与通知**。客户端一侧复用 ADMIN-US-233 失去查看权时的处理：收到 `revoked` 或命令成功后关库、离开频道、锁定工作台的本机记录，显示无权访问页（C12「一个工作台」，没有另一个空间可去）。页面上的说明复用 233 的 `space-left-notice`（标识名沿用），`data-reason` 取 `left`，写明「你已退出工作台」与此设备保留的未推送项数。给管理员的通知用 ADMIN-US-233 落地的通知类别扩展（通知表 `pr_id` 可空、带类别与详情），新增「成员离开后的遗留」一类：收件人是退出之后全部持有 manage 的有效成员；详情是退出者的标识与当时的邮箱、进行中的分支数与进行中的变更请求数，不含业务内容；两个数都为 0 时不发这条通知（成员变动仍在成员表与审计里可查）。通知行的 `data-notice-kind` 取 `member-left`，ADMIN-US-254 为移出成员写的同一类别沿用它。
- **「名下」的计数口径**。同 C09：「名下」按分支的当前所有者计，变更请求按其来源分支的当前所有者计，不按作者字段；进行中的分支是未删除、未归档、未合并、未被接替的已登记分支，含审核中的；进行中的变更请求是未送审或审核中的。阶段 3 还没有移交、分支归档、删除与接替，与 ADMIN-US-241 移除确认框同一读法：分支按任务的 `owner_id` 计、排除已有已合并变更请求的，变更请求按 `author_id` 计状态为 `draft`、`review` 的；服务端在退出命令的事务里计数，`server/scope.ts` 给退出命令的加载清单补一个按成员计数的读取，不把整批任务载入状态。ADMIN-US-254 交付后改按当前所有者计，ADMIN-US-253、ADMIN-US-256 交付后排除对应状态。
- **阶段 3～4 的遗留怎么写**。这期间没有移交（ADMIN-US-254，阶段 5），C09 又不让管理员直接归档或删除别人的分支，团队分支列表也随 254 才出现；管理员能做的只有在变更请求页关闭进行中的变更请求（`pr_state` 经 `managePr()` 要求 merge）。所以退出确认框与给管理员的通知只写现在做得到的：变更请求可以由有合并权的成员在变更请求页关闭；分支保持原状、内容不丢，分支移交随后提供。不写「由管理员处理」。ADMIN-US-254 交付时把这两处的句子改为可移交、可关闭，并在通知上加移交与关闭动作，同时让移出成员写同一类别。这段空档登记在计划的「分阶段与过渡」。
- **入口的登记**。在 ADMIN-US-242 的功能权限表（`space-features.ts`）登记「退出工作台」一行（有效成员）；对应命令加进 `server/space-features.contract.spec.ts` 的矩阵。入口在账号菜单（ADMIN-US-241 的 `client/account-menu.ts`），排在「我的角色」之下、「退出账号」之上，与退出账号分开写明；离线时保留、停用并写明需要联网。
- **三端对称**。退出确认框与接任者选择是协作包的一份原生 DOM，放在本故事新增的 `client/leave-workbench.ts`（原计划放 ADMIN-US-271 的 `client/space-lifecycle.ts`，271 随 D-25 不交付），由账号菜单调用；退出成功之后三端各自的路由响应内核的同名事件、显示无权访问页，事件名与载荷进对称性测试。文案进 `messages.ts` 的词条目录。
- **testid**（登记进 ADMIN-US-227 的契约）：账号菜单里的 `workbench-leave`（离线时带 `data-disabled-reason="offline"`）；确认框 `leave-confirm`，内含后果行 `leave-confirm-effect`（`data-effect`：`unpushed`、`owned`、`unsent`、`tabs`）、`leave-confirm-submit`、`leave-confirm-cancel` 与接任者选择 `leave-successor`，只剩本人时的说明 `leave-no-successor` 与前往「邀请成员」的 `leave-invite`；退出后的说明条沿用 `space-left-notice`（`data-reason="left"`）；通知行 `data-notice-kind="member-left"`。
- **用例账号**。取 [ADMIN-US-225](ADMIN-US-225-fullstack-acceptance-base-evidence-continuity.md) 的角色夹具；有成员管理、没有合并权的自定义成员由用例以管理员会话调用改权限命令临时生成（225 不预置）；待确认请求由用例在发出后拦截响应构造。

## 实现文件

- `rxdb-admin-template/packages/collaboration/src/server/membership.ts` —— 退出命令；调用 ADMIN-US-241 的六项俱全不变式函数；给管理员写「成员离开后的遗留」通知
- `rxdb-admin-template/packages/collaboration/src/server/engine.ts` —— 退出的重放处理
- `rxdb-admin-template/packages/collaboration/src/server/input.ts` —— 退出命令的字段规则
- `rxdb-admin-template/packages/collaboration/src/server/scope.ts` —— 退出命令加入治理行排他锁；加载清单补按成员计数的读取
- `rxdb-admin-template/packages/collaboration/src/model.ts` —— `Command` 增加退出；通知类别清单（ADMIN-US-233 新增）登记 `member-left`
- `rxdb-admin-template/packages/collaboration/src/client/leave-workbench.ts`（新增）—— 退出确认框、接任者选择与只剩本人时的说明
- `rxdb-admin-template/packages/collaboration/src/client/controller.ts` —— 退出前的未保存输入拦截、待确认请求的核对、先接任再退出的两条命令、退出后的结果判定
- `rxdb-admin-template/packages/collaboration/src/client/sync-workbench.ts`（由 ADMIN-US-227 新增）—— 退出前的跨标签页询问
- `rxdb-admin-template/packages/collaboration/src/client/account-menu.ts` —— 账号菜单里的「退出工作台」入口
- `rxdb-admin-template/packages/collaboration/src/client/notifications-view.ts` —— 渲染「成员离开后的遗留」通知
- `rxdb-admin-template/packages/collaboration/src/client/pr-view.ts` —— `auditLabels` 补退出的名称（ADMIN-US-259 交付时并入登记表）
- `rxdb-admin-template/packages/collaboration/src/space-features.ts`（由 ADMIN-US-242 新增）—— 登记「退出工作台」一行
- `rxdb-admin-template/packages/collaboration/src/messages.ts` —— 确认框、接任、只剩本人时的说明、待确认核对与通知的词条
- `rxdb-admin-template/apps/react/src/app/app.tsx`、`rxdb-admin-template/apps/angular/src/app/app.ts`、`rxdb-admin-template/apps/vue/src/app/app-layout.vue` —— 响应「已退出工作台」事件，显示无权访问页
- `rxdb-admin-template/packages/collaboration/src/server/engine.spec.ts` —— 退出的六项俱全不变式（唯一的管理员不先接任即退出被拒，另有只持有 manage 的成员时同样被拒；只剩本人一名成员时退出被拒）、没有遗留时不写成员离开的通知
- `rxdb-admin-template/packages/collaboration/src/client/controller.spec.ts` —— 退出前核对待确认请求：已接受、未收到、查不出三种结果
- `rxdb-admin-template/packages/collaboration/src/server/space-features.contract.spec.ts`（由 ADMIN-US-242 新增）—— 矩阵加入退出命令
- `rxdb-admin-template/packages/collaboration/e2e/shell/`（由 ADMIN-US-225 新增的目录）—— 三端退出、接任与负例（新增）
- 实际另有：`rxdb-admin-template/packages/collaboration/src/client/leave-workbench-entry.ts`（新增，轻量入口与菜单项）、`src/client/task-ledger.ts`（本机记下主动退出）、`src/client/space-unavailable.ts` 与 `src/client/mount.ts`（说明条 `data-reason="left"`）、`src/server/store.ts`、`src/server/memory.testing.ts`、`src/server/pg-workspace.ts`（按成员计数）、`src/reader.ts`（`OwnedWork` 移到 `model.ts`）、`src/server/leave.spec.ts`、`src/server/leave.integration.spec.ts`、`src/client/leave-workbench.spec.ts` 与 `e2e/shell/leave-workbench.spec.ts`（均为新增）；三端应用的三个文件不用改（见验收证据之后的偏差）

## References

- [统一工作台改动清单](../../plans/unified-workbench-tasks.md)（ADMIN-US-244 的退出部分并入本故事；信息架构：账号菜单）
- [同步、空间与分支体验重做：方案与实施计划](../../plans/sync-workbench-redesign-tasks.md)
- [协作共享契约](../../collaboration-contract.md)：C01 修订第 ④ 项（主动退出）、C08「角色与权限」（六项俱全不变式）「降权、撤权与退出」、C09「状态与转换」里成员离开时的数量口径、C07「待确认请求」「需要处理与通知」、C12「一个工作台」（退出后显示无权访问页）
- [决策 D-14～D-24](../../decisions.md#d-14单一数据通道)：D-18（六项俱全不变式，退出与接任按它判定）及其末尾的 D-25 修订注；[D-25](../../decisions.md#d-25废除空间统一进共享工作台取消直接推送以压缩合并进入主干)
- [ADMIN-EPIC-007](../../epics/ADMIN-EPIC-007.md)
- 前置：[ADMIN-US-241 角色预设与成员管理](ADMIN-US-241-role-presets-member-management.md)（管理员角色常量、不变式函数、把接任者设为管理员、账号菜单）
- 前置：[ADMIN-US-233 权限变化的即时反馈](ADMIN-US-233-permission-change-feedback.md)（锁定工作台的本机副本与无权访问页、通知表的类别与详情两列）
- 前置：[ADMIN-US-234 只在此设备的内容：退出拦截、导出与移除](ADMIN-US-234-device-only-content-protection.md)（「此设备上的数据」、导出与跨标签页询问）
- 已取消：[ADMIN-US-244 自助创建团队空间与空间生命周期](../../archive/collaboration/ADMIN-US-244-self-serve-team-space-lifecycle.md)（D-25 不交付；主动退出与退出时的不变式由本故事接住）、[ADMIN-US-271 空间改名、归档与恢复](../../archive/collaboration/ADMIN-US-271-space-rename-archive-restore.md)（D-25 不交付；归档中的退出随之取消）
- 同阶段：[ADMIN-US-245 邀请：按角色、落地卡片一键加入](ADMIN-US-245-role-based-invite-landing-card.md)（只剩本人时先邀请的去处）
- 前序阶段：[ADMIN-US-232 需要处理：分叉、结果不确定与会话过期](ADMIN-US-232-needs-attention-divergence-uncertain-session.md)（待确认记录）、[ADMIN-US-237 进入共享工作台、路由与上下文恢复](ADMIN-US-237-space-switcher-routes-restore.md)、[ADMIN-US-227 同步工作台内核、三端同名绑定与顶栏同步组](ADMIN-US-227-sync-workbench-kernel-bindings-header.md)（testid 契约）、[ADMIN-US-225 三端全栈验收基座、角色预置账号与旧验收证据连续性](ADMIN-US-225-fullstack-acceptance-base-evidence-continuity.md)
- 后续：[ADMIN-US-254 团队分支：看见同事在改什么，并能移交](ADMIN-US-254-team-branches-transfer.md)（遗留分支的移交与「名下」口径）、[ADMIN-US-259 审计日志](ADMIN-US-259-space-audit-log.md)、[ADMIN-US-265 变更请求收件箱、通知与在线成员进入外壳](ADMIN-US-265-review-inbox-notifications-presence-in-shell.md)（铃铛）
