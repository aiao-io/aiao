---
id: ADMIN-US-271
title: 空间改名、归档与恢复
status: Blocked
priority: Medium
epic: ADMIN-EPIC-007
created: 2026-11-30
updated: 2026-12-01
tags: [admin, space, lifecycle, archive, security, collaboration]
dependsOn: [ADMIN-US-224, ADMIN-US-233, ADMIN-US-242, ADMIN-US-243, ADMIN-US-244]
capabilities: [rxdb:US-029, rxdb:US-039]
---

# 用户故事：空间改名、归档与恢复

> 2026-12-13 归档。D-25 废除空间，工作台不提供改名、归档、恢复与删除；代码里没有这条故事的实现。正文记录当时的设计。见 [D-25](../../decisions.md#d-25废除空间统一进共享工作台取消直接推送以压缩合并进入主干) 与 [D-38](../../decisions.md#d-38撤回受阻的五条故事并归档)。

## 作为/我想要/以便

**作为** 空间管理员，以及空间里的成员
**我想要** 给空间改名；空间不用了就归档，全员只读但数据都在，需要时再恢复
**以便** 空间不用了也有明确的收尾方式，又不必删除任何数据

## 背景

- **不交付（2026-12-01）**：[D-25](../../decisions.md#d-25废除空间统一进共享工作台取消直接推送以压缩合并进入主干) 废除空间：一个部署只有一个共享工作台，由可信初始化建立，不提供改名、归档、恢复与删除（[C12](../../collaboration-contract.md#c12统一工作台主干写入与压缩合并)「一个工作台」）。产品负责人已于 2026-12-01 确认；本故事标 Blocked、不交付，编号不复用，下文保留作立项记录。处置见[统一工作台改动清单](../../plans/unified-workbench-tasks.md)。
- 交付阶段：阶段 3，顺序与出口见[计划](../../plans/sync-workbench-redesign-tasks.md#分阶段交付)；归属 [ADMIN-EPIC-007](../../epics/ADMIN-EPIC-007.md)。与 [ADMIN-US-244](ADMIN-US-244-self-serve-team-space-lifecycle.md)（自助创建）、[ADMIN-US-272](../../stories/collaboration/ADMIN-US-272-leave-space-succession.md)（退出与接任）同阶段，三条各自交付、各自关闭。承接的旧验收：无。
- 现状：引擎的命令清单（协作包 `rxdb-admin-template/packages/collaboration/src/` 下的 `model.ts` 的 `Command`，本节其余路径同此前缀）里没有改名、归档与恢复；空间名称在初始化后不可改；命令入口用的专用数据库角色对治理行只能更新 `schema_version`、`policy_version` 两列（迁移 `202611180001_service_role.sql`）。空间一旦建出就一直开着：契约 C08 不提供永久删除，也没有只读的收尾状态。
- 为什么要变：ADMIN-US-244 之后空间由用户自己创建，用完要有收尾方式。归档保留全部数据、分支、变更请求与审计，只是全员只读，恢复后一切如前，比删除安全。规则见[共享契约的下一版规则](../../collaboration-contract.md#下一版规则) C08 的「本机库与空间上下文」与功能权限表，以及 C07 的「需要处理与通知」。

## 范围边界

### In Scope

- 管理员改名：空间内成员不刷新即看到新名称，留审计；名称规则与创建相同（ADMIN-US-244）
- 管理员归档与恢复：归档前列出尚未进入主干的分支与进行中的变更请求；归档期间全员只读并由服务端强制，各页常驻说明、入口写明原因、角色显示不变；恢复后回到归档前的状态
- 切换器把已归档的空间放进列表末尾默认收起的「已归档」分组；已归档的空间仍可进入浏览与拉取
- 离线时改名、归档与恢复的入口停用并写明原因
- 安全负例：非管理员的改名、归档与恢复；归档期间的写命令
- 安全评审：授权快照对已归档空间的改动、治理行的列级授权增量与归档只读的服务端强制

### Out of Scope

- 永久删除空间：不在本轮；契约 C08 规定不提供
- 自助创建与每个账号的上限：[ADMIN-US-244](ADMIN-US-244-self-serve-team-space-lifecycle.md)；已归档的空间仍计入创建者的已创建数，名额不因归档释放（D-21）
- 成员退出与接任：[ADMIN-US-272](../../stories/collaboration/ADMIN-US-272-leave-space-succession.md)；归档不限制退出
- 空间设置页本身：[ADMIN-US-243](../../stories/collaboration/ADMIN-US-243-space-settings-protection-stages.md)；本故事在该页登记「空间」分区
- 归档期间受邀人一侧的落地卡片与管理员一侧的邀请入口：[ADMIN-US-245](../../stories/collaboration/ADMIN-US-245-role-based-invite-landing-card.md)
- 个人空间的改名、归档与恢复：不提供，服务端拒绝（[ADMIN-US-266](ADMIN-US-266-personal-space.md)）
- 审计页与事件的可读句式：[ADMIN-US-259](../../stories/collaboration/ADMIN-US-259-space-audit-log.md)；本故事只在现有的审计动作标签里补新动作的名称
- 改名、归档与恢复的站内通知：不发，有未推送修改的设备进「需要处理」，其余靠切换器的已归档标记与各入口的停用原因（计划「实施口径 · 空间、路由与成员」）

### 前置的平台能力

- 不依赖平台新能力。已有并直接使用：授权快照来源 `public.rxdb_caller_grants()` 与本地写入口按快照拒绝（[US-029](../../../../requirements/stories/core/US-029-rbac-owner-role-permission.md)、[US-039](../../../../requirements/stories/core/US-039-instance-access-scope.md)），归档期间的只读靠它落到实体页。

## 验收标准

| #   | 前置条件                                                                                                             | 操作                                                                                                                                                           | 预期结果                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | 状态 |
| --- | -------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 甲是「市场部」的管理员；成员乙正开着该空间的页面，成员丙在另一个空间                                                 | 甲在空间设置把名称改为「市场与品牌」并保存；再分别以空名称与超过 64 个字符的名称保存                                                                           | 乙不刷新，切换器与页面上的空间名都变为新名称；丙下一次展开切换器时看到新名称。审计有一条改名，详情带原名称与新名称。各成员的本机副本、当前分支与未推送修改不变。空名称与超过 64 个字符的名称被拒并说明原因，名称不变                                                                                                                                                                                                                                                                                                                                                                                                          | ⬜   |
| 2   | 「市场部」有 2 条已推送但尚未进入主干的分支与 1 条进行中的变更请求；合并者丙、编辑者乙与只读成员丁各开着该空间的页面 | 甲在空间设置点「归档空间」并确认；乙、丙、丁不刷新查看各页、账号菜单与切换器                                                                                   | 确认框列出 2 条尚未进入主干的分支与 1 条进行中的变更请求，并写明其他成员设备上未推送的修改无法统计、归档后全员只能浏览与拉取。归档后全体成员不刷新即只读：空间内每个页面常驻写明空间已归档、只能浏览与拉取、管理员恢复后恢复原有功能，甲在这条说明上另有前往恢复的入口；实体页的行只读并写明空间已归档；各角色原本可用的推送、合并、评论、处理讨论、批准与退回修改、撤销阻塞意见、撤回或关闭变更请求、成员与邀请、改名与主干保护的保存入口保留、可聚焦但停用，写明空间已归档；需要编辑权的新建分支、送审、恢复到某个版本与「从本机数据导入…」入口不出现；账号菜单仍显示原角色并标明空间已归档；浏览与拉取照常。审计有一条归档 | ⬜   |
| 3   | 接上一条；编辑者乙在此设备上有 2 项未推送修改                                                                        | 乙不刷新观察顶栏并尝试推送；打开同步中心                                                                                                                       | 乙的 2 项修改仍在，推送停用并写明空间已归档，不写成角色变化；乙的「需要处理」里有一条，写明空间已归档、未推送 2 项，只存在于此设备，可导出修改清单；任何成员都没有收到关于归档的站内通知                                                                                                                                                                                                                                                                                                                                                                                                                                      | ⬜   |
| 4   | 接上一条                                                                                                             | 甲点「恢复空间」并确认                                                                                                                                         | 恢复后主干保护、成员与角色、分支与变更请求都与归档前相同；各端不刷新即恢复原有入口；乙的 2 项可以推送，「需要处理」那一条与常驻说明自动消失。审计有一条恢复                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | ⬜   |
| 5   | 账号甲是 3 个团队空间的成员，其中 1 个已归档，是甲自助创建的                                                         | 展开空间切换器；展开「已归档」分组并进入那个空间；查看创建入口写明的已创建数                                                                                   | 已归档的空间不在常规列表里，而在列表末尾的「已归档」分组里，分组默认收起并写明个数；展开后可以进入它浏览与拉取。归档之后甲的已创建数不变，名额没有释放                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | ⬜   |
| 6   | 管理员打开了空间设置；随后设备离线                                                                                   | 查看改名、归档与恢复的入口                                                                                                                                     | 三个入口保留、可聚焦但停用，写明需要联网；不留下待确认的请求                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | ⬜   |
| 7   | ADMIN-US-225 预置的角色账号；一个已归档的空间；归档之前管理员在该空间有一次已成功的推送                              | 以非管理员的有效会话绕过界面直接调用改名、归档与恢复；在已归档的空间里以管理员与合并者的会话调用推送、合并、评论、邀请与改角色；管理员用那次推送的原幂等键重放 | 前两类请求全部被拒，数据库里没有新增或改动的行；归档期间的拒绝写明空间已归档，不写成权限不足。重放返回原回执，不因归档改判为失败。非管理员的界面上没有改名、归档与恢复入口                                                                                                                                                                                                                                                                                                                                                                                                                                                    | ⬜   |
| 8   | 授权快照函数对已归档空间的改动、治理行的列级授权增量与归档的服务端强制都已实现                                       | 按仓库的评审规则对技术笔记「安全评审」所列范围逐项评审                                                                                                         | 每一项都有结论；发现的问题都已登记为仓库根 `requirements/reviews/admin-collaboration/` 下的 review 并已 Resolved；范围、所评提交与逐项结论写进 ADMIN-US-244 的安全评审验证记录，本故事的验收证据链接到它                                                                                                                                                                                                                                                                                                                                                                                                                      | ⬜   |
| 9   | 三端（Angular / React / Vue）；ADMIN-US-225 预置的角色账号                                                           | 运行同一份用例：改名、归档与恢复、归档期间各角色的入口与说明、切换器的「已归档」分组、离线与绕过界面的负例                                                     | 结果、文案与 testid 一致，任一端缺入口即失败                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | ⬜   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：尚未实现。交付时按 AC 编号补测试文件与复验命令，三端各有同层证据；AC#8 链接安全评审的验证记录。

## 技术笔记

未带前缀的路径相对协作包源码 `rxdb-admin-template/packages/collaboration/src/`；以 `rxdb-admin-template/` 开头的是仓库根路径。

- **三条新命令**：改名、归档、恢复。都改治理行，加入 `server/scope.ts` 的 `exclusive`（治理行排他锁），与在途的普通命令按提交顺序裁决；都要求 manage。各留一条审计，详情不含邮箱；改名的结果带原名称，审计详情因此同时有原名称与新名称（ADMIN-US-259 的可读文案读它）。名称规则与 ADMIN-US-244 相同（去掉首尾空白后 1～64 个字符，不要求唯一），改名与创建调用同一个校验函数。ADMIN-US-259（阶段 5）交付前，审计仍是现有的折叠表：三个新动作的名称补进 `client/pr-view.ts` 的 `auditLabels`，否则表里显示内部动作名；259 交付时这些标签并入它的事件文案登记表。
- **治理行的新列与列级授权**。新列：状态（active / archived）。专用角色增加 `SELECT (status)` 与 `UPDATE (name, status)`。`public.admin_workspaces` 投影带出状态，供切换器分组与标记。迁移幂等、可重复执行，登记到 `rxdb-admin-template/deploy/migrations.json`；`rxdb-admin-template:migration-check` 的目录快照与 `server/service-role.integration.spec.ts` 的权限断言同批更新（ADMIN-US-220 AC#4、ADMIN-US-217 AC#1 复验）。
- **入口的登记**。在 ADMIN-US-242 的功能权限表（`space-features.ts`）登记一行：空间改名、归档与恢复（manage，团队空间，无权时菜单与入口不出现）；对应命令加进 `server/space-features.contract.spec.ts` 的矩阵。三个入口放在 ADMIN-US-243 设置页的分区登记表里，登记一个「空间」分区（所需功能键取这一行），排在「主干保护」之后。
- **归档的服务端强制**。治理行为 archived 时，`engine.ts` 的 `plan()` 与 `execute()` 在授权与回执判定之后、分派之前拒绝除恢复、退出与标记通知已读之外的全部命令，错误码单列（建议 `archived`，HTTP 层按 `statusOf()` 的缺省落到 409），客户端据此写明原因。归档之前已成功的请求用原幂等键重放时照常返回原回执（C06），不因归档改判为失败。这是状态检查，不改 `authorize()` 的权限口径。归档期间角色调整同样被拒（C08）；退出不受归档限制，已归档空间里唯一一名六项俱全的管理员怎样退出见 [ADMIN-US-272](../../stories/collaboration/ADMIN-US-272-leave-space-succession.md)。
- **归档期间的界面**。三端 EntityList 没有外部只读开关（计划的平台缺口），实体页的写入口只随授权快照显隐。做法分四层：
  1. 授权快照：`public.rxdb_caller_grants()`（迁移 `202611290001_rxdb_caller_grants.sql`）对已归档的空间交出的权限去掉 edit，本地写入即被平台拒绝、写入口收起；引擎对已归档空间的 edit 同样不放行，`server/caller-grants.integration.spec.ts` 的同口径比对（ADMIN-US-224 AC#7）加上归档一列。只去掉 edit：manage 要留着，管理员才进得了设置页去恢复。
  2. 入口：ADMIN-US-242 的判定纯函数增加空间状态入参。已归档时按三条判定：归档期间被服务端拒绝、而快照仍允许的功能（合并、评论、处理讨论、批准与退回修改、撤销阻塞意见、撤回或关闭变更请求、成员与邀请、改名、主干保护的保存）判为停用，原因码 `space-archived`；需要 edit、而表里「无权时」本来就是保留的两行，「写数据」（实体页的行只读）与「推送」，同样判为停用、原因码 `space-archived`，不按缺 edit 处理，所以界面写空间已归档而不是我的角色；需要 edit、无权时不出现的功能（新建分支、送审与请求合并、命名分支上的「合并到主干」、更新分支、恢复到某个版本、从本机数据导入）照旧不出现，由常驻说明解释。浏览、拉取、同步中心、恢复与退出照常。之后的故事登记的新行（分支管理、更新分支、直接推送等）按它们在表里的「无权时」一列走同一套规则，不各写判断。
  3. 顶栏与说明：推送的原因登记在 ADMIN-US-227 的停用原因表（`client/sync-reasons.ts`）：`space-archived`，适用推送，位置在 `offline` 之后、`grants-unknown` 之前，因而先于 `no-edit` 命中；下一步写「管理员恢复空间后可以推送」，不放按钮。ADMIN-US-237 的空间布局顶部常驻一条归档说明，持有 manage 的成员在说明上另有前往空间设置「空间」分区的链接。ADMIN-US-238 实体页的只读说明读「写数据」一行的同一个原因码 `space-archived`（见上一条），写空间已归档而不是我的角色。
  4. 角色显示：快照缺 edit 是归档造成的，界面不当作角色变化。内核写位置信号时，已归档空间的角色取 ADMIN-US-237 切换器缓存里该空间的角色（来自成员投影，归档不改成员行），并带上已归档标记；ADMIN-US-241 的账号菜单据此显示「原角色 · 空间已归档」。这只是显示，入口判定仍只读快照（C08）。
- **归档与需要处理**。归档与恢复的广播让各端重读授权快照与空间行。ADMIN-US-233 的「需要处理」条目按「快照里没有 edit 且此设备有未推送修改」派生，归档会让同一条件成立：沿用 233 的条目（`kind` 为 `permission`，动作仍是导出与放弃），空间状态为已归档时原因写「空间已归档」、不写新角色，恢复后随快照自动消失；归档不另发站内通知，也不写角色变更通知。归档那一刻已经打开的编辑表单怎样处理，与 ADMIN-US-233 同属 [ADMIN-US-226](../../stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md) 随 V1 记录的补充观测，按其结论处理。
- **广播**。`model.ts` 的 `signalKinds` 没有「空间自身变化」这一类，`server/signal.ts` 的 `broadcastOf()` 也不产生。增加一类，改名、归档、恢复时发出；`server/state-changes.ts` 的 `WorkspaceChanges` 要先带出治理行名称与状态的变化，`broadcastOf()` 才能据此标记。新类别仍在 `changed` 事件的载荷里，`admin_private.broadcast()` 只放行 `changed` 与 `revoked` 两种事件，不用改。客户端收到后重读空间行与授权快照，并更新切换器的本机缓存。不在该空间频道上的成员靠切换器的在线读取得到新名称与状态。ADMIN-US-248 的部署命令设置配额时也发这一类。
- **切换器的「已归档」分组**。ADMIN-US-237 的切换器按成员投影列出空间；本故事按投影里的状态把已归档的空间移到列表末尾的「已归档」分组，分组默认收起、标题写明个数，展开状态不跨页面保留。已归档的空间可以照常进入，浏览与拉取照常。空间列表页同样分组。名额口径不变：已归档的空间仍计入创建者的已创建数（ADMIN-US-244、D-21）。
- **归档确认框里的数字**。「尚未进入主干的分支」取云端已登记、未合并的分支数，「进行中的变更请求」取未关闭未合并的变更请求数，都来自现有只读投影。其他成员设备上未推送的修改服务端不知道，确认框如实写明。
- **离线与结果不确定**。三条命令都要在线发出：离线时入口保留、停用并写明需要联网，不产生待确认请求（C07）。在线发出后回执丢失时，按 [ADMIN-US-232](../../stories/collaboration/ADMIN-US-232-needs-attention-divergence-uncertain-session.md) 成为一条不拦任何操作的「需要处理」条目，联网后自动查一次回执，不自动重发。
- **安全评审**。范围：`rxdb_caller_grants()` 对已归档空间去掉 edit 的改动与它和引擎的同口径；治理行列级授权增量（`SELECT (status)`、`UPDATE (name, status)`）；归档只读的服务端强制与重放语义。与 ADMIN-US-244 的建空间函数同批评审；本故事晚于那次评审合入时单独补评，结论追加进同一份验证记录（ADMIN-US-244 的 `requirements/plans/space-self-serve-security-review.md`）。有未关闭的发现不合入。
- **三端对称**。改名、归档、恢复的确认框是协作包的一份原生 DOM（`client/elements.ts` 的 `modal()`），由 ADMIN-US-243 的设置页调用；切换器分组在 ADMIN-US-237 的协作包切换器里实现。文案进 `messages.ts` 的词条目录。
- **testid**（登记进 ADMIN-US-227 的契约）：设置页「空间」分区（`settings-section` 的 `data-section` 取 `space`）里的 `space-rename`、`space-archive`、`space-restore`；确认框 `space-lifecycle-confirm`（带 `data-action`：`archive`、`restore`，内含 `space-lifecycle-confirm-submit`、`space-lifecycle-confirm-cancel`）；切换器行上的 `data-archived` 与「已归档」分组 `space-archived-group`；归档常驻说明 `space-archived-notice`；停用原因 `space-archived`。
- **用例账号**。取 [ADMIN-US-225](../../stories/collaboration/ADMIN-US-225-fullstack-acceptance-base-evidence-continuity.md) 的角色夹具；自助创建的空间由用例经 ADMIN-US-244 的创建命令建出。

## 实现文件

- `rxdb-admin-template/supabase/migrations/` —— 新增一条迁移（新增）：治理行状态列、列级授权、`admin_workspaces` 投影带出状态、`rxdb_caller_grants()` 对已归档空间去掉 edit
- `rxdb-admin-template/deploy/migrations.json`、`rxdb-admin-template/deploy/scripts/migration-check.mjs` —— 登记新迁移的回滚说明；目录快照纳入新列与授权
- `rxdb-admin-template/packages/collaboration/src/server/membership.ts` —— 改名、归档、恢复三条命令（与 `member`、`policy` 同属持治理行排他锁的命令）；改名的结果带原名称
- `rxdb-admin-template/packages/collaboration/src/server/engine.ts` —— 归档状态下的命令拒绝与重放
- `rxdb-admin-template/packages/collaboration/src/server/input.ts` —— 三条命令的字段规则，名称沿用 ADMIN-US-244 的校验函数
- `rxdb-admin-template/packages/collaboration/src/server/scope.ts` —— 新命令加入治理行排他锁与加载清单
- `rxdb-admin-template/packages/collaboration/src/server/pg-workspace.ts` —— 治理行读写名称与状态
- `rxdb-admin-template/packages/collaboration/src/server/state-changes.ts` —— `WorkspaceChanges` 带出治理行名称与状态的变化
- `rxdb-admin-template/packages/collaboration/src/server/signal.ts` —— 空间自身变化的广播类别
- `rxdb-admin-template/packages/collaboration/src/model.ts` —— `Command` 增加改名、归档、恢复；`Workspace` 增加状态；`signalKinds` 增加一类
- `rxdb-admin-template/packages/collaboration/src/reader.ts` —— `workspaces()` 读状态
- `rxdb-admin-template/packages/collaboration/src/client/space-lifecycle.ts`（新增）—— 改名、归档与恢复确认框的原生 DOM
- `rxdb-admin-template/packages/collaboration/src/client/controller.ts` —— 生命周期命令的发送与结果不确定时的条目
- `rxdb-admin-template/packages/collaboration/src/client/pr-view.ts` —— `auditLabels` 补改名、归档、恢复三个动作的名称（ADMIN-US-259 交付时并入登记表）
- `rxdb-admin-template/packages/collaboration/src/client/sync-reasons.ts`（由 ADMIN-US-227 新增）—— 登记停用原因 `space-archived`
- `rxdb-admin-template/packages/collaboration/src/client/space-directory.ts`（由 ADMIN-US-237 新增）—— 读空间状态，切换器与空间列表页的「已归档」分组
- `rxdb-admin-template/packages/collaboration/src/client/settings-view.ts`（由 ADMIN-US-243 新增）—— 登记「空间」分区：改名、归档与恢复
- `rxdb-admin-template/packages/collaboration/src/client/sync-workbench.ts`（由 ADMIN-US-227 新增）—— 已归档空间的位置信号取切换器缓存的角色并带已归档标记；归档常驻说明
- `rxdb-admin-template/packages/collaboration/src/space-features.ts`（由 ADMIN-US-242 新增）—— 登记改名、归档与恢复一行；判定函数增加空间状态入参与原因码 `space-archived`
- `rxdb-admin-template/packages/collaboration/src/messages.ts` —— 确认框、常驻说明、停用原因与审计动作的词条
- `rxdb-admin-template/packages/collaboration/src/server/engine.spec.ts` —— 三条命令的授权、归档期间的拒绝清单、归档前请求的重放
- `rxdb-admin-template/packages/collaboration/src/server/service-role.integration.spec.ts` —— 专用角色对状态列与名称列的列级授权
- `rxdb-admin-template/packages/collaboration/src/server/caller-grants.integration.spec.ts` —— 已归档空间的授权快照与引擎同口径
- `rxdb-admin-template/packages/collaboration/src/server/contract.integration.spec.ts` —— 三条命令在 Node 与 Edge 入口结果一致
- `rxdb-admin-template/packages/collaboration/src/server/space-features.contract.spec.ts`（由 ADMIN-US-242 新增）—— 矩阵加入三条命令与归档状态
- `rxdb-admin-template/packages/collaboration/e2e/shell/`（由 ADMIN-US-225 新增的目录）—— 三端改名、归档与恢复、切换器分组与绕过界面的负例（新增）
- `rxdb-admin-template/packages/collaboration/README.md`、`rxdb-admin-template/deploy/README.md` —— 专用角色权限清单、归档与恢复的说明

## References

- [同步、空间与分支体验重做：方案与实施计划](../../plans/sync-workbench-redesign-tasks.md)
- [协作共享契约](../../collaboration-contract.md)：C08「本机库与空间上下文」「授权来源」「功能权限表」、C07「需要处理与通知」
- [决策 D-14～D-24](../../decisions.md#d-14单一数据通道)：D-18、D-21
- [ADMIN-EPIC-007](../../epics/ADMIN-EPIC-007.md)
- 前置：[ADMIN-US-243 主干保护：三档与审批阶段配置](../../stories/collaboration/ADMIN-US-243-space-settings-protection-stages.md)（设置页与分区登记表）
- 前置：[ADMIN-US-242 按角色显隐：菜单、路由、顶栏与页面入口同一口径](../../stories/collaboration/ADMIN-US-242-role-based-visibility.md)（功能权限表与判定函数）
- 前置：[ADMIN-US-233 权限变化的即时反馈](../../stories/collaboration/ADMIN-US-233-permission-change-feedback.md)（需要处理条目的派生）
- 前置：[ADMIN-US-224 团队库接入标准 Supabase 适配器：身份核对、成员授权快照与按权限显隐](../../stories/collaboration/ADMIN-US-224-team-database-standard-grants.md)（AC#7 同口径比对加归档一列）
- 前置：[ADMIN-US-244 自助创建团队空间](ADMIN-US-244-self-serve-team-space-lifecycle.md)（名称规则、已创建数、安全评审的验证记录）
- 同阶段：[ADMIN-US-272 退出工作台与接任](../../stories/collaboration/ADMIN-US-272-leave-space-succession.md)、[ADMIN-US-245 邀请：按角色、落地卡片一键加入](../../stories/collaboration/ADMIN-US-245-role-based-invite-landing-card.md)（归档期间的卡片与邀请入口）
- 前序阶段：[ADMIN-US-237 进入共享工作台、路由与上下文恢复](../../stories/collaboration/ADMIN-US-237-space-switcher-routes-restore.md)（切换器与缓存）、[ADMIN-US-238 工作台的实体页](../../stories/collaboration/ADMIN-US-238-team-space-entity-pages.md)（实体页的只读说明）、[ADMIN-US-227 同步工作台内核、三端同名绑定与顶栏同步组](../../stories/collaboration/ADMIN-US-227-sync-workbench-kernel-bindings-header.md)（停用原因表、testid 契约）、[ADMIN-US-232 需要处理：分叉、结果不确定与会话过期](../../stories/collaboration/ADMIN-US-232-needs-attention-divergence-uncertain-session.md)、[ADMIN-US-226 阶段 0 技术验证与平台缺口立项](../../stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md)（V1 的补充观测）
- 后续：[ADMIN-US-259 审计日志](../../stories/collaboration/ADMIN-US-259-space-audit-log.md)（新事件的可读文案）、[ADMIN-US-248 工作台规模、配额与保留](../../stories/collaboration/ADMIN-US-248-space-scale-quota-retention.md)（沿用「空间自身变化」广播）、[ADMIN-US-266 个人空间：每个账号自带、推送即上云](ADMIN-US-266-personal-space.md)（个人空间拒绝这三条命令）
- 平台能力：[US-029 按作用域的成员写权限：实体声明作用域与所需权限，本地写入口快速拒绝，三端按行显隐入口](../../../../requirements/stories/core/US-029-rbac-owner-role-permission.md)
- 平台能力：[US-039 整库一个作用域：库里每一行都属于同一个团队时，实体不带作用域列也能按授权快照判定写入、三端按权限显隐](../../../../requirements/stories/core/US-039-instance-access-scope.md)
