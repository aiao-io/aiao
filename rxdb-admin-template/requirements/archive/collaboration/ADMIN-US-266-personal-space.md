---
id: ADMIN-US-266
title: 个人空间：每个账号自带、推送即上云
status: Blocked
priority: Medium
epic: ADMIN-EPIC-010
created: 2026-11-29
updated: 2026-12-01
tags: [admin, space, personal, sync, isolation, quota, collaboration]
dependsOn:
  [
    ADMIN-US-226,
    ADMIN-US-234,
    ADMIN-US-238,
    ADMIN-US-242,
    ADMIN-US-244,
    ADMIN-US-248,
    ADMIN-US-261,
    ADMIN-US-240,
    ADMIN-US-258,
    ADMIN-US-259,
    ADMIN-US-265
  ]
capabilities: [rxdb:US-035, rxdb:US-306]
---

# 用户故事：个人空间：每个账号自带、推送即上云

> 2026-12-13 归档。D-25 取消个人空间，每人在共享工作台里自己的分支上修改与推送；代码里没有这条故事的实现。正文记录当时的设计。见 [D-25](../../decisions.md#d-25废除空间统一进共享工作台取消直接推送以压缩合并进入主干) 与 [D-38](../../decisions.md#d-38撤回受阻的五条故事并归档)。

## 作为/我想要/以便

**作为** 没有被任何人邀请、只想管好自己数据的登录用户
**我想要** 不用创建、不用等邀请就有一个只属于我的空间，在里面保存、推送，换一台设备拉取就能接着用
**以便** 个人数据换设备不丢，界面和操作与团队空间是同一套，不用另学一遍

## 解锁条件

价值待证（根 [CONVENTIONS「价值待证」](../../../../requirements/CONVENTIONS.md#价值待证)）：产品尚未上线，还没有用户因为个人数据不能跨设备而受阻；方向已定（计划「先定的方向」第 4 项），执行需产品负责人单独确认。留在 Backlog，阶段 2 之后的试用验证点之前不排期（[计划](../../plans/sync-workbench-redesign-tasks.md#阶段-2同步中心与出错路径)）。同时满足以下两条即可提请解锁：

- 试用中出现个人数据需要跨设备或上云的诉求；
- 产品负责人确认阶段 8 开工。

解锁之后仍以下文背景里的硬前提为条件：直接推送验证与规模复测都在预算之内。

## 背景

- **不交付（2026-12-01）**：[D-25](../../decisions.md#d-25废除空间统一进共享工作台取消直接推送以压缩合并进入主干) 取消个人空间：一个部署只有一个共享工作台，每人在自己的分支上修改与推送；本机工作台库在工作台具备它的全部功能之后由 [ADMIN-US-267](../../stories/collaboration/ADMIN-US-267-migrate-local-data-into-personal-space.md) 下线，不并入个人空间，旧数据不迁。产品负责人已于 2026-12-01 确认；本故事标 Blocked、不交付，编号不复用，下文保留作立项记录。处置见[统一工作台改动清单](../../plans/unified-workbench-tasks.md)。
- 交付阶段：阶段 8，顺序与出口见[计划](../../plans/sync-workbench-redesign-tasks.md#分阶段交付)；归属 [ADMIN-EPIC-010](../../epics/ADMIN-EPIC-010.md)。承接的旧验收：无。整个 Epic 需产品负责人单独确认（计划「待产品负责人确认的决策」第 4 项）：不确认则阶段 8 取消，空间切换器长期保留「本机数据（未同步）」，个人数据跨设备只能靠备份文件。另有一条硬前提：契约 C10 写明个人空间以 [ADMIN-US-226](../../stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md) 的直接推送验证与 [ADMIN-US-248](../../stories/collaboration/ADMIN-US-248-space-scale-quota-retention.md) 的规模复测都在预算之内为条件，任一项不通过本故事不进入本轮。
- 现状（个人数据不上云）：三端 `apps/{react,angular,vue}/src/app/rxdb/setup_rxdb.ts` 的 `createWorkbenchDatabase()` 给每个账号开一个 sqlite-wasm（IndexedDB）本机库，库级同步为 `SyncType.None`，不登记任何远端适配器；换设备只能在备份页（三端 `pages/backup-page.*`）导出再恢复。
- 现状（没有只属于一个人的空间）：空间要么由可信初始化脚本创建，要么（阶段 3 起）由用户自助创建团队空间（[ADMIN-US-244](ADMIN-US-244-self-serve-team-space-lifecycle.md)）。治理表 `admin_private.workspaces` 没有类型列，成员、邀请、主干保护对所有空间一视同仁；新账号登录后要先建空间或接受邀请才有可上云的地方。
- 规则依据：[决策 D-14～D-24](../../decisions.md#d-14单一数据通道) 中的 D-14（个人空间同样走提交交换与服务端合并，不另开日志同步）、D-21（自动创建个人空间与自助建团队空间只经同一条定义者函数）；[共享契约的下一版规则](../../collaboration-contract.md#下一版规则) C08（个人空间只有本人一名成员、固定为管理员、不能邀请，其他账号经界面或读取接口都读不到任何内容）与 C10（固定为直接推送，服务端拒绝修改它的主干保护，单次上限、中间状态与配额同样适用）。
- 与同 Epic 两条故事的分工：本故事只让个人空间存在并可用。交付后同一账号在一台设备上有两处个人数据：个人空间与原来的「本机数据（未同步）」，两者是互不相通的两个本机库（C08）。把旧本机数据搬进个人空间、让原工作台地址指向个人空间归 [ADMIN-US-267](../../stories/collaboration/ADMIN-US-267-migrate-local-data-into-personal-space.md)；个人空间的备份恢复归 [ADMIN-US-268](../../stories/collaboration/ADMIN-US-268-backup-restore-cloud-reconcile.md)。

## 范围边界

### In Scope

- 自动拥有：邮箱已验证的账号在线进入应用后，空间切换器里就有「个人空间」，不需要创建步骤；按账号幂等，多设备、多标签页、重试都不会出现第二个
- 固定形态：只有本人一名成员、角色为管理员；主干保护固定为直接推送；名称固定显示为「个人空间」（随界面语言）
- 与团队空间同一套外壳：实体页、顶栏同步组、同步中心、分支、历史与审计；保存后推送即进入主干，另一台设备同账号拉取可见
- 个人空间里用不到的入口不出现（本故事是这份清单的出处，C08）：成员与角色、邀请、变更请求（含其中的评论、审核与批准并合并）、送审与请求合并、分支移交、分支页的「团队分支」分区与「已归档」分区的「全部成员」筛选（ADMIN-US-254）、退出空间、改名与归档，以及顶栏的通知铃铛与在线成员（ADMIN-US-265）；主干保护只读并说明原因，给出「需要和别人一起维护数据，请创建团队空间」
- 读隔离的服务端证明：其他账号经空间切换器、直达地址、全部只读投影与读取函数、命令入口、实时频道都得不到个人空间的任何内容，也分辨不出它是否存在
- 固定形态由服务端强制：上一条清单里每个入口对应的命令，以及主干保护的修改，对个人空间一律拒绝并写明个人空间不支持这项操作；同一账号不会有第二个个人空间
- 配额：个人空间沿用每空间的版本数与存储配额，部署者可以单独给个人空间一个默认值；超限时推送被拒并说明；个人空间不占用每个账号可自助创建的团队空间数
- 首次说明按个人空间的写法，都不出现「空间成员」：主干位置的首次保存与首次推送沿用 [ADMIN-US-261](ADMIN-US-261-direct-push-to-main.md) 技术笔记「主干位置的说明与提示文案」里个人空间的两句；命名分支上的首次推送说明写「已推送到云端的同一条分支，你的其他设备可以取回；合并到主干后才成为正式数据」
- 首次进入需要联网并有说明；载入过之后离线可浏览与编辑

### Out of Scope

- 旧本机数据的搬入、原工作台地址指向个人空间、工作台库下线：[ADMIN-US-267](../../stories/collaboration/ADMIN-US-267-migrate-local-data-into-personal-space.md)。本故事交付时不自动导入、不自动上传任何本机数据
- 个人空间的备份恢复：[ADMIN-US-268](../../stories/collaboration/ADMIN-US-268-backup-restore-cloud-reconcile.md)
- 把个人空间升级为团队空间、把个人空间的数据搬进团队空间：不在本轮。需要协作时新建团队空间
- 个人数据走日志同步或 RLS 直写：不做（D-14）
- 哪些实体进个人空间：与团队空间相同，由 [ADMIN-US-246](../../stories/collaboration/ADMIN-US-246-entity-space-declaration-schema-rollout.md) 的声明决定；246 交付前只有资产样例的三个实体
- 直接推送的确认条、冲突与检查不通过的处置、单次上限与「已上传、尚未进入主干」：[ADMIN-US-261](ADMIN-US-261-direct-push-to-main.md)，个人空间原样沿用
- 配额的计量、设置页用量区与超限条目本身：[ADMIN-US-248](../../stories/collaboration/ADMIN-US-248-space-scale-quota-retention.md)；按账号或全站的总量配额不在本轮
- 删除个人空间、注销账号时清除云端数据：不在本轮（C08 不提供永久删除）
- 把个人空间里的单条数据分享给别人：不做，空间内没有行级读隔离，只能建团队空间
- 个人空间的搜索与概览：随 [ADMIN-US-247](../../stories/collaboration/ADMIN-US-247-team-space-search-dashboard.md)，与团队空间同时出现或同时不出现

### 前置的平台能力

- 不依赖平台新能力。已有并直接使用：按身份命名并绑定的本机库（[US-035](../../../../requirements/stories/core/US-035-identity-bound-local-database.md)）、工作树与版本操作（[US-306](../../../../requirements/stories/collaboration/US-306-working-tree-commits.md)）。
- 继续用产品私有的协作服务端；平台的提交图远端交换与仅经合并写入仍是 Backlog（计划「平台缺口」末行），不作前置。

## 验收标准

| #   | 前置条件                                                                                                                                       | 操作                                                                                                                                                                                                                                                                                                         | 预期结果                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | 状态 |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 在线；账号甲刚用邮箱验证码登录，没有加入任何空间；账号丙在升级前已是某个团队空间的成员；两个账号的本机数据里都有记录                           | 甲在两台设备（两个互不共享存储的浏览器环境）上同时进入应用并打开空间切换器，其中一台再开一个标签页；三处同时点「个人空间」；丙进入应用并打开空间切换器                                                                                                                                                       | 甲的三处都只列出一个「个人空间」，置顶，角色为管理员；切换器的团队空间一栏仍有「还没有团队空间」一行；空间列表页置顶一张个人空间卡片，其下仍是没有团队空间时的引导页（ADMIN-US-240），说明句讲团队空间，不出现「你还没有任何空间」之类的说法；进入后是空的空间。云端甲名下恰好一个个人空间：空间标识是服务端生成的 UUID，一名成员、六项权限、主干保护为直接推送、主干没有任何记录，审计里只有一条创建记录，审计页把它显示为可读的「创建了个人空间」，不是「未登记的事件」。丙除原来的团队空间外同样得到一个个人空间。没有任何本机数据被导入或上传：个人空间的实体页里没有本机数据的记录，命令入口没有收到带业务数据的请求                                                                      | ⬜   |
| 2   | 甲在设备一与设备二都已进入过个人空间；此账号在设备一没有关闭过任何首次保存与首次推送的说明                                                     | 设备一新增并保存 2 条记录，点「推送」并确认；设备二点「拉取」，改其中一条的一个字段后推送；设备一再拉取，随后点「新建分支…」，在新分支上保存 1 条记录并推送                                                                                                                                                  | 设备一保存后分支芯片显示「主干 · 2 项尚未进入主干」，上下文条写明「未推送 2 项，只存在于此设备」，实体页上方出现「修改已保存在此设备，推送后直接进入主干，在你的其他设备上拉取后可见」；推送成功后 ↑N 归零，结果提示附「已进入主干，在你的其他设备上拉取后可见」。设备二不刷新 ↓N 变为 1（一个版本），拉取后列表出现这 2 条，记录内容与设备一逐字段相同；设备二的修改推送后，设备一拉取可见。新分支上的推送成功后结果提示附「已推送到云端的同一条分支，你的其他设备可以取回；合并到主干后才成为正式数据」，主干不变。这几句说明都不出现「空间成员」。全程没有审核步骤，历史里主干位置的每次推送各有一个主干版本，标「直接推送」，说明是推送时写的说明，人物标为合并人甲（ADMIN-US-258 的呈现） | ⬜   |
| 3   | 甲已进入个人空间                                                                                                                               | 查看侧栏、空间设置、空间切换器里个人空间一行与顶栏主动作                                                                                                                                                                                                                                                     | 侧栏没有「成员与角色」与「变更请求」；分支页没有「移交」、没有「团队分支」分区，「已归档」分区没有「全部成员」筛选；其余菜单与团队空间相同；空间设置里主干保护显示为直接推送、不可修改，并写明个人空间固定为直接推送；没有邀请、改名、归档入口；切换器里个人空间没有「退出空间」；顶栏不出现「送审」「请求合并」、通知铃铛与在线成员。设置页有一句「需要和别人一起维护数据，请创建团队空间」，点它进入创建团队空间的向导                                                                                                                                                                                                                                                                       | ⬜   |
| 4   | 甲的个人空间主干有记录、另有一条已推送的分支；账号乙已登录，是另一个团队空间的成员                                                             | 乙查看空间切换器与空间列表页；乙直接打开甲个人空间的地址；乙以有效会话绕过界面，按甲个人空间的标识逐个读取只读投影与读取函数，向命令入口发送上传、评论与合并命令，并订阅该空间的实时频道                                                                                                                     | 乙的切换器与列表页里没有甲的个人空间；直达地址显示无权访问页，不显示空间名；每个只读投影返回空、每个读取函数返回空值；命令全部被拒，拒绝内容与空间不存在时相同；实时频道订阅被拒；乙的授权快照里没有这个空间。甲的主干、分支与审计没有任何变化                                                                                                                                                                                                                                                                                                                                                                                                                                                 | ⬜   |
| 5   | 甲已有个人空间，其中有一条已推送的命名分支，并且还没有自助创建过团队空间                                                                       | 甲以有效会话绕过界面直接向命令入口发送：邀请另一个邮箱、把乙加为成员、修改自己的权限、给主干保护加一个审批阶段、为那条分支创建变更请求并送审、把它移交给乙、改名、归档、退出个人空间，并再发两次创建个人空间：一次不带空间标识，一次在请求里自带一个空间标识；随后甲在界面上连续自助创建团队空间直到达到上限 | 除不带空间标识的那次创建外全部被拒：自带空间标识的那次按请求字段不合法拒绝，其余写明个人空间不支持这项操作；成员仍只有甲、六项权限不变、主干保护仍是直接推送、名称与状态不变，那条分支的所有者仍是甲、没有任何变更请求。不带空间标识的那次返回已有的那个个人空间，云端仍只有一个。甲仍可创建满每个账号的上限数量（默认 5 个）的团队空间，个人空间不计入已创建数                                                                                                                                                                                                                                                                                                                                | ⬜   |
| 6   | 分三个场景：甲在此设备已登录但从未进入过个人空间，设备离线；甲在此设备已载入过个人空间，关闭全部标签页后离线；在线首次进入时创建请求的回执丢失 | 第一个场景点「个人空间」，恢复联网后再点一次；第二个场景重新打开个人空间，保存一条记录，再恢复联网；第三个场景按提示重试                                                                                                                                                                                     | 第一个：显示「首次使用个人空间需要联网」并写明联网后再点一次，不显示数据、不空白、不报错，没有留下待确认的请求；联网后进入并完成首次载入。第二个：实体页可浏览，保存成功且 ↑N 加 1，推送停用并写明离线；恢复联网后不自动推送。第三个：重试进入的是同一个个人空间，云端只有一个，没有重复的创建审计                                                                                                                                                                                                                                                                                                                                                                                             | ⬜   |
| 7   | 部署者把个人空间的版本数配额配置为 5 个，甲的个人空间版本数用量为 3 个；甲停在主干位置                                                         | 甲保存 1 项并推送，查看侧栏与空间设置的用量区；再保存 1 项并推送；再保存 3 项并推送；部署者提高配额后甲再推送                                                                                                                                                                                                | 第一次推送成功、用量到 4 个：侧栏「空间设置」出现接近上限的标记，用量区显示用量、配额与百分比并标明版本数接近上限；服务端没有给这个空间写入「用量接近上限」通知，界面上也没有通知铃铛。第二次推送成功、用量到 5 个。第三次推送被拒：提示写明版本数已达上限、当前用量与配额，并写明个人空间的上限由部署者设置、需要提高时联系部署者；云端没有新增版本；3 项修改保留并仍计入 ↑N；「需要处理」出现一条超过配额的条目，可导出修改清单。提高配额后推送成功，条目消失                                                                                                                                                                                                                                | ⬜   |
| 8   | 甲在此设备的个人空间有 2 项未推送修改；同一浏览器里乙随后要登录                                                                                | 甲点「退出账号」并确认仍然退出；乙登录后进入自己的个人空间并打开「此设备上的数据」；乙退出后甲重新登录                                                                                                                                                                                                       | 甲退出前的确认里列出「个人空间 2 项」并写明这些修改只在此设备。乙进入的是乙自己的个人空间，看不到甲的记录、甲的副本与未推送项数。甲重新登录后个人空间的 2 项未推送修改仍在，↑N 为 2                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | ⬜   |
| 9   | 三端（Angular / React / Vue）                                                                                                                  | 以三个应用为目标运行同一份两设备、两账号用例，界面语言中文与英文各一遍                                                                                                                                                                                                                                       | 结果、文案与 testid 一致；「个人空间」的名称随语言切换；任一端缺入口或多出不该有的入口即失败。服务端、迁移与读隔离的集成用例与框架无关，注明只跑一份                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | ⬜   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：尚未实现。交付时按 AC 编号补测试文件与复验命令，三端各有同层证据。AC#1 的并发创建与唯一性、AC#4 的读隔离、AC#5 的服务端拒绝在真栈（Supabase 加命令入口）上断言，并在 `server/read-projections.integration.spec.ts` 与 `e2e/deployed-rls.spec.ts` 各有一组；单测或浏览器层通过不算。

## 技术笔记

未带前缀的路径相对协作包源码 `rxdb-admin-template/packages/collaboration/src/`；以 `rxdb-admin-template/` 开头的是仓库根路径。

- **个人空间就是一个空间**。服务端它是一行工作区加一行成员，客户端它是一个按「身份 × 空间 × 应用」派生的空间库：`client/team-database.ts` 的 `openTeamDatabase()` 照常调用应用的 `createTeamDatabase(scope, identity)`，库名由 `teamDatabaseName()` 把用户、空间、应用三项散列进去，与工作台库（`getRxDBIdentityDatabaseName(基础名, 身份)`）不同名，互不相干。推送、拉取、分支、历史、同步中心、修复都走团队空间的同一份代码，本故事不为个人空间写第二套。
- **类型列与唯一约束（新迁移）**。`admin_private.workspaces` 加类型列（`team` / `personal`，默认 `team`，存量空间全部是 `team`）；在 ADMIN-US-244 新增的创建者列上建部分唯一索引，条件是类型为 `personal`，每个账号至多一个。只读投影 `public.admin_workspaces`（迁移 `202611180002_exchange_commits.sql`）带出类型，供切换器置顶与取名。专用角色 `admin_collaboration` 对类型列只读（列级 `SELECT`），不能改。迁移幂等，登记进 `rxdb-admin-template/deploy/migrations.json`，目录快照与 `server/service-role.integration.spec.ts` 的权限断言同批更新（ADMIN-US-217 AC#1、ADMIN-US-220 AC#4 复验）。
- **复用建空间函数**。ADMIN-US-244 的定义者函数增加类型入参。类型为 `personal` 时：不统计也不受每个账号的团队空间上限约束；按创建者幂等——该创建者已有个人空间时返回已有的那个，不看请求的幂等键（`operationId`）；没有时与团队空间一样由函数生成空间标识（`gen_random_uuid()` 的文本形式）新建。创建命令不带空间标识，带了即按请求字段不合法拒绝（ADMIN-US-244，`server/input.ts` 的 `object()` 拒绝未登记的字段），所以个人空间的标识不由客户端给出，也不由用户标识推导，不存在可被别人抢先占用的个人空间标识。并发由函数里按创建者取的事务级咨询锁串行，唯一索引是第二道保证。函数仍只做工作区行、主干头、版本行三处插入（D-21）。
- **创建命令**。沿用 ADMIN-US-244 的创建路径：`server/handler.ts` 先用调用者自己的令牌经 `identities.confirm()` 向 Auth 确认邮箱已验证，再进 `server/repository.ts` 的自助创建方法。`server/engine.ts` 的 `bootstrap()`（244 已把初始审批阶段与审计动作做成入参）传零个审批阶段与个人空间自己的审计动作（建议名 `create_personal_space`），审计里能分清是自动建的个人空间还是自助建的团队空间。这个动作名不是命令类型名，[ADMIN-US-259](../../stories/collaboration/ADMIN-US-259-space-audit-log.md) 完备性测试的全集里没有它，按 259 的约定由本故事补两处：动作名作为服务端导出常量，追加进 `server/input.ts` 导出的「不经命令产生的审计动作」清单（259 交付时有 `bootstrap` 与 ADMIN-US-248 的设置配额两项）；在 `client/audit-text.ts` 登记文案「创建了个人空间」，类别为「空间」。漏登记时审计页显示「未登记的事件」，完备性测试失败（AC#1）。名称不落库（`name` 列存空串；244 的名称规则「去掉首尾空白后 1～64 个字符」对个人空间不适用，创建命令的名称字段对个人空间必须为空），界面按类型显示词条「个人空间」并随语言切换；凡是显示空间名的位置（切换器、退出确认、「此设备上的数据」、通知）走同一个取名函数。数据模式清单用随函数打包的那一份（244）。
- **什么时候创建**。本机数据路由的首屏不加载内核（ADMIN-US-227 AC#2），所以不在登录后立刻建。两个时机：空间切换器展开并在线读到成员投影里没有个人空间时；进入个人空间路由时。两处都发同一条幂等的创建命令，成功后把空间标识记进 ADMIN-US-237 的切换器缓存。切换器里的「个人空间」一行是静态的，不依赖云端是否已建；点它时缓存里还没有空间标识，就先在线确保创建再进入。离线且缓存里没有个人空间标识时，落到 237 的不可进入说明页（`space-unavailable`，原因 `offline-first-entry`），文案换成个人空间的说法。
- **固定形态的服务端强制**。`model.ts` 的 `Workspace` 增加类型，`server/pg-workspace.ts` 读它。`server/engine.ts` 的 `plan()` 与 `execute()` 在授权之后、分派之前，对类型为 `personal` 的空间拒绝两类命令：一是功能权限表里适用空间为团队空间的各行对应的命令——今天的 `invite`、`revoke_invite`、`member`（以及无从发生的 `accept_invite`），变更请求与讨论的 `pr`、`pr_state`、`candidate`、`review`、`dismiss`、`merge`、`thread`、`reply`、`edit_comment`、`resolve_thread`、`subscribe`，以及之后的故事新增的改名、归档、恢复（ADMIN-US-271）、退出（ADMIN-US-272）、移交（ADMIN-US-254）、送审与请求合并（ADMIN-US-262）、批准并合并与开启自动合并（ADMIN-US-263）；二是 `policy`（C10：个人空间的主干保护不能改，空间设置一行本身适用全部空间）。错误码单列，客户端据此写明原因。照常放行的是 `task`、`upload`、`fork`、`schema`（ADMIN-US-246 的部署登记）、`read_notice` 与 ADMIN-US-261 的两条命令 `direct_push`（直接推送）和 `merge_branch`（命名分支「合并到主干」，均为暂名）；后两者在命令内部建出的变更请求（直接推送的是隐式的）不经上面这些命令类型。这是状态检查，与 244 的「已归档」检查放在同一处，不改 `server/access.ts` 的 `authorize()` 口径。`server/engine.spec.ts` 按 `model.ts` 的命令清单逐条断言放行或拒绝，并与 ADMIN-US-242 的 `server/space-features.contract.spec.ts` 对照适用空间一列，新增命令时漏判即失败。
- **读隔离不新增机制，新增的是证明**。全部只读投影与读取函数都按成员关系过滤（`admin_private.can_read()`，或 `m.user_id = auth.uid() AND m.can_read`，迁移 `202611170004_supabase_native.sql`、`202611180002_exchange_commits.sql`），实时私有频道由 `realtime.messages` 上的策略按成员裁决，`public.rxdb_caller_grants()`（迁移 `202611290001_rxdb_caller_grants.sql`）只交出调用者自己的成员行。个人空间只有一行成员，隔离由这些现有机制得到。本故事在 `server/read-projections.integration.spec.ts` 与 `rxdb-admin-template/packages/collaboration/e2e/deployed-rls.spec.ts` 各加一组以个人空间为对象的非成员用例，逐个投影、逐个读取函数、命令入口与频道断言；命令入口对非成员与对不存在的空间返回同一种拒绝（今天 `server/service.ts` 的 `runCommand()` 对不存在的空间、`server/access.ts` 的 `authorize()` 对非成员都是 `forbidden` 加同一句文案，保持）。
- **直接推送**。个人空间是零个审批阶段，本人同时持有 edit 与 merge，停在主干位置，推送走 ADMIN-US-261 的复合命令；确认条、冲突、检查不通过、单次上限与中间状态都沿用 261，不另写。个人空间里仍可以「新建分支…」，命名分支推送后用「合并到主干」进入主干（C10）。两台设备同时改同一字段，后推送的一方按 261 的冲突规则被整笔拦下，先拉取再处理。
- **首次说明**。ADMIN-US-240 的说明（`client/hints.ts`，240 新增）按位置与空间类型取文案，个人空间里都不出现「空间成员」（AC#2）。主干位置的首次保存与首次推送沿用 261 技术笔记「主干位置的说明与提示文案」里个人空间的两句：「修改已保存在此设备，推送后直接进入主干，在你的其他设备上拉取后可见」「已进入主干，在你的其他设备上拉取后可见」。命名分支上的首次推送说明，240 的前半句「空间成员现在可以看到」在个人空间不成立，261 给直接推送空间命名分支的写法也沿用这个前半句，所以个人空间整句改为「已推送到云端的同一条分支，你的其他设备可以取回；合并到主干后才成为正式数据」。命名分支上的首次保存说明（推送之前只有我能看到）与首次拉取说明照用 240。标识沿用 `hint-first-save`、`hint-first-push` 与 261 加的 `data-position`，已关闭集合不另加标识：个人空间与团队空间的同一位置共用一个关闭记录。
- **入口的显隐**。ADMIN-US-242 的功能权限表（`space-features.ts`）已有必填的「适用空间」一列（全部，或只限团队空间），判定函数的入参带空间类型，类型不适用时判为隐藏、不带原因。本故事按 C08 核对这一列并以本故事为清单出处：成员与角色、邀请、变更请求（浏览、评论、标为必须处理、处理讨论、批准与退回、撤销阻塞意见、生成合并预览、撤回或关闭、变更请求的「合并到主干」与开启自动合并、批准并合并）、送审与请求合并、分支移交、分支页的「团队分支」分区与「已归档」分区的「全部成员」筛选、退出空间、空间改名、归档与恢复，都只限团队空间。「移交分支」只限团队空间的理由：个人空间只有本人一名成员，没有可接收的人（ADMIN-US-254 登记时已按此声明）。「团队分支」分区与「全部成员」筛选的理由相同：个人空间里没有别人的分支（隐式分支本来就不列出，C09），两处永远为空；ADMIN-US-254 已按本清单把它们登记为只限团队空间，分支页在个人空间只有「我的分支」与只含自己分支的「已归档」。契约 C08 功能权限表与个人空间清单以本清单为准。顶栏的通知铃铛与在线成员（ADMIN-US-265 的 `mountNotifications()`、`mountPresence()`）按空间类型在个人空间不渲染，切换器上个人空间一行没有待我审核数。空间列表页（`client/team-picker.ts`）置顶个人空间卡片；ADMIN-US-240 的引导页（`onboarding-empty-spaces`）仍以「没有任何团队空间」为出现条件，排在个人空间卡片之下，说明句讲团队空间（与谁一起用一份数据），不能写成「你还没有任何空间」。空间切换器（`client/space-switcher.ts`）置顶个人空间一行，240 的「还没有团队空间」一行（`switcher-no-spaces`）留在团队空间一栏，点它仍到引导页。交付时按 240 的技术笔记复核这两处文案，AC#1 断言。ADMIN-US-243 的设置页分区登记表（`client/settings-view.ts`）在个人空间只登记主干保护（只读说明）、用量与配额（248）和「需要协作」提示。入口隐藏不是安全边界，对应的服务端拒绝见上一条，AC#5 逐条覆盖。
- **配额**。ADMIN-US-248 的部署级默认配额经函数环境给出，读取与校验在 `server/config.ts`。本故事加一项个人空间的默认值，缺省与团队空间相同；判定点不变（`server/tasks.ts` 的上传与 261 的复合命令）；已上传的命名分支「合并到主干」不判定配额（C10）。接近上限的标记与超过配额的「需要处理」条目由 248 产生，个人空间里照常出现。个人空间没有通知铃铛（ADMIN-US-265），接近上限只在设置页用量区与侧栏标记呈现：本故事在 248 的写入点（`server/pg-workspace.ts` 的 `publish()`）对个人空间不写「用量接近上限」通知。超限提示里的出路文案按类型区分：团队空间是联系管理员，个人空间写明上限由部署者设置、需要提高时联系部署者。个人空间让空间总数随账号数增长：248 的预算表按单个空间测，部署手册要写明「账号数 × 个人空间配额」是存储上界。
- **数据模式升级的规模**。ADMIN-US-246 的部署登记命令遍历全部空间；有了个人空间，空间数约等于账号数加团队数。登记命令的耗时与分批要在本故事交付时按预期账号数复测一次，结果写进部署手册。
- **安全评审**。在 244 的评审范围上追加：类型分支、个人空间按创建者幂等（不看幂等键）且标识由函数分配、按创建者的部分唯一索引、对个人空间的命令拒绝清单、`publish()` 对个人空间跳过「用量接近上限」通知。按仓库的评审规则进行，发现的问题登记在仓库根 `requirements/reviews/admin-collaboration/`；评审范围与结论写进本故事的验收证据。有未关闭的发现不合入。
- **三端对称**。本故事没有新的三端组件：切换器里的一行、设置页的分区、说明页的文案都在协作包的原生 DOM 里，三端只在路由上认空间标识。testid（建议，登记进 ADMIN-US-227 的契约）：切换器与空间列表页上的空间行加 `data-space-kind`（`team`、`personal`），设置页的「需要协作」提示 `settings-personal-collaborate`，主干保护的只读说明沿用 243 分区的标识并加 `data-locked`。两设备用两个互不共享存储的浏览器上下文表示，同一账号各登录一次；用例放 ADMIN-US-225 的三端外壳用例目录，服务端与迁移的集成用例只跑一份。

## 实现文件

- `rxdb-admin-template/supabase/migrations/`（新增一条迁移）—— 工作区类型列、按创建者的部分唯一索引、`admin_workspaces` 投影带出类型、建空间函数的类型入参与个人空间的幂等规则、专用角色对类型列的只读授权
- `rxdb-admin-template/deploy/migrations.json` —— 登记新迁移与回滚说明
- `rxdb-admin-template/deploy/scripts/migration-check.mjs` —— 目录快照纳入新列、索引与函数签名
- `rxdb-admin-template/packages/collaboration/src/model.ts` —— `Workspace` 增加类型；创建命令增加类型字段
- `rxdb-admin-template/packages/collaboration/src/server/engine.ts` —— `bootstrap()` 按类型给出零个审批阶段与审计动作；对个人空间拒绝适用空间为团队空间的命令与 `policy`
- `rxdb-admin-template/packages/collaboration/src/server/repository.ts` —— 自助创建方法带上类型，个人空间按创建者返回已有空间
- `rxdb-admin-template/packages/collaboration/src/server/handler.ts`、`rxdb-admin-template/packages/collaboration/src/server/input.ts` —— 创建命令的类型字段与校验；个人空间创建的审计动作名作为导出常量，追加进「不经命令产生的审计动作」清单
- `rxdb-admin-template/packages/collaboration/src/client/audit-text.ts`（由 ADMIN-US-259 新增）—— 登记个人空间创建的文案「创建了个人空间」，类别为「空间」
- `rxdb-admin-template/packages/collaboration/src/server/pg-workspace.ts` —— 治理行读出类型；`publish()` 里 ADMIN-US-248 的「用量接近上限」通知对个人空间不写
- `rxdb-admin-template/packages/collaboration/src/server/config.ts` —— 个人空间默认配额的读取与校验
- `rxdb-admin-template/packages/collaboration/src/reader.ts` —— `workspaces()` 与它的行类型 `WorkspaceRow`、`WorkspaceEntry` 带出类型
- `rxdb-admin-template/packages/collaboration/src/space-features.ts`（由 ADMIN-US-242 新增）—— 按本故事的清单核对「适用空间」一列（含「移交分支」「团队分支」分区与「已归档」的「全部成员」筛选只限团队空间）；判定函数接入空间类型
- `rxdb-admin-template/packages/collaboration/src/client/settings-view.ts`（由 ADMIN-US-243 新增）—— 个人空间的分区清单与「需要协作」提示
- `rxdb-admin-template/packages/collaboration/src/client/hints.ts`（由 ADMIN-US-240 新增）—— 按空间类型取首次说明：主干位置用 261 的个人空间两句，命名分支上的首次推送用个人空间的写法
- `rxdb-admin-template/packages/collaboration/src/client/notification-bell.ts`、`rxdb-admin-template/packages/collaboration/src/client/presence-menu.ts`（由 ADMIN-US-265 新增）—— 个人空间不渲染铃铛与在线成员
- `rxdb-admin-template/packages/collaboration/src/client/controller.ts` —— 确保个人空间存在、创建结果不确定时的重试、进入个人空间
- `rxdb-admin-template/packages/collaboration/src/client/team-picker.ts` —— 空间列表页置顶个人空间卡片；ADMIN-US-240 的引导页排在其下，文案按 240 复核
- `rxdb-admin-template/packages/collaboration/src/client/space-switcher.ts`（由 ADMIN-US-237 新增）—— 置顶个人空间一行；「还没有团队空间」一行留在团队空间一栏
- `rxdb-admin-template/packages/collaboration/src/messages.ts` —— 「个人空间」名称、固定形态的说明、拒绝原因与首次需要联网的中英文词条
- `rxdb-admin-template/packages/collaboration/src/server/engine.spec.ts` —— 个人空间对每个命令类型的放行或拒绝与初始状态
- `rxdb-admin-template/packages/collaboration/src/server/space-features.contract.spec.ts`（由 ADMIN-US-242 新增）—— 适用空间为团队空间的行与个人空间拒绝清单逐行对照
- `rxdb-admin-template/packages/collaboration/src/server/repository.integration.spec.ts` —— 并发创建只得一个、重试返回同一个、不计入团队空间上限
- `rxdb-admin-template/packages/collaboration/src/server/read-projections.integration.spec.ts` —— 非成员对个人空间的全部投影、读取函数与频道
- `rxdb-admin-template/packages/collaboration/src/server/service-role.integration.spec.ts` —— 专用角色对类型列只读、仍不能直接插入工作区行
- `rxdb-admin-template/packages/collaboration/src/server/contract.integration.spec.ts` —— 创建个人空间在 Node 与 Edge 入口结果一致，含邮箱未验证的拒绝
- `rxdb-admin-template/packages/collaboration/e2e/deployed-rls.spec.ts` —— 已部署环境上的个人空间读隔离
- `rxdb-admin-template/packages/collaboration/e2e/shell/`（由 ADMIN-US-225 新增的目录）—— 三端两设备、两账号用例
- `rxdb-admin-template/packages/collaboration/README.md`、`rxdb-admin-template/deploy/README.md` —— 个人空间的配额配置、存储上界与数据模式升级的规模说明

## References

- [同步、空间与分支体验重做：方案与实施计划](../../plans/sync-workbench-redesign-tasks.md)：待确认决策第 4 项、风险「直接推送把合并变成高频」「阶段 8 退役工作台库是一次集中切换」
- [协作共享契约](../../collaboration-contract.md)：C08「本机库与空间上下文」「功能权限表」、C10「个人空间与默认值」「单次上限与中间状态」、C06 的补充③
- [决策 D-14～D-24](../../decisions.md#d-14单一数据通道)：D-14、D-17、D-21
- [ADMIN-EPIC-010](../../epics/ADMIN-EPIC-010.md)
- 前置：[ADMIN-US-244 自助创建团队空间与空间生命周期](ADMIN-US-244-self-serve-team-space-lifecycle.md)（建空间函数、创建者列、创建命令）
- 前置：[ADMIN-US-261 直接推送到主干](ADMIN-US-261-direct-push-to-main.md)
- 前置：[ADMIN-US-238 工作台的实体页](../../stories/collaboration/ADMIN-US-238-team-space-entity-pages.md)
- 前置：[ADMIN-US-234 只在此设备的内容：退出拦截、导出与移除](../../stories/collaboration/ADMIN-US-234-device-only-content-protection.md)
- 前置：[ADMIN-US-248 工作台规模、配额与保留](../../stories/collaboration/ADMIN-US-248-space-scale-quota-retention.md)（规模复测结论决定本故事是否进入本轮）
- 前置：[ADMIN-US-242 按角色显隐：菜单、路由、顶栏与页面入口同一口径](../../stories/collaboration/ADMIN-US-242-role-based-visibility.md)（功能权限表与适用空间一列）
- 前置：[ADMIN-US-226 阶段 0 技术验证与平台缺口立项](../../stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md)（V6 决定直接推送与本故事是否进入本轮）
- 前置：[ADMIN-US-240 首次使用引导与空态](../../stories/collaboration/ADMIN-US-240-first-use-guidance-empty-states.md)（空间列表页的引导排在个人空间卡片之下）
- 前置：[ADMIN-US-258 版本历史、对比与恢复](../../stories/collaboration/ADMIN-US-258-version-history-compare-restore.md)（直接推送版本在历史里的呈现）
- 前置：[ADMIN-US-259 审计日志](../../stories/collaboration/ADMIN-US-259-space-audit-log.md)（审计文案登记表与完备性测试）
- 前置：[ADMIN-US-265 变更请求收件箱、通知与在线成员进入外壳](../../stories/collaboration/ADMIN-US-265-review-inbox-notifications-presence-in-shell.md)（铃铛与在线成员在个人空间不渲染）
- 相关：[ADMIN-US-237 进入共享工作台、路由与上下文恢复](../../stories/collaboration/ADMIN-US-237-space-switcher-routes-restore.md)（切换器、缓存与不可进入说明页）、[ADMIN-US-243 主干保护：三档与审批阶段配置](../../stories/collaboration/ADMIN-US-243-space-settings-protection-stages.md)（设置页）、[ADMIN-US-246 实体接入工作台：声明、启动期校验与数据模式升级](../../stories/collaboration/ADMIN-US-246-entity-space-declaration-schema-rollout.md)、[ADMIN-US-254 团队分支：看见同事在改什么，并能移交](../../stories/collaboration/ADMIN-US-254-team-branches-transfer.md)（移交、「团队分支」分区与「全部成员」筛选在个人空间不适用）、[ADMIN-US-262 一步送审与请求合并](../../stories/collaboration/ADMIN-US-262-one-step-submit-request-merge.md)、[ADMIN-US-263 审核一屏完成：合并条件清单、批准并合并与自动合并](../../stories/collaboration/ADMIN-US-263-single-screen-review-merge-checklist.md)（这两条的命令在个人空间被拒）、[ADMIN-US-225 三端全栈验收基座、角色预置账号与旧验收证据连续性](../../stories/collaboration/ADMIN-US-225-fullstack-acceptance-base-evidence-continuity.md)
- 后续：[ADMIN-US-267 本机工作台库下线](../../stories/collaboration/ADMIN-US-267-migrate-local-data-into-personal-space.md)、[ADMIN-US-268 工作台的导出与云端重建](../../stories/collaboration/ADMIN-US-268-backup-restore-cloud-reconcile.md)
- 旧故事：[ADMIN-US-222 本机库按账号隔离：工作台库与团队库按身份命名并绑定](../../stories/collaboration/ADMIN-US-222-identity-bound-local-databases.md)（个人空间库同样按身份绑定）、[ADMIN-US-220 协作服务只部署 Supabase 即可运行](../../stories/collaboration/ADMIN-US-220-supabase-only-deployment.md)（专用角色权限清单复验）、[ADMIN-US-219 协作读取、实时与身份校验改用 Supabase 原生能力](../../stories/collaboration/ADMIN-US-219-supabase-native-read-realtime.md)（只读投影与频道授权）
- 平台能力：[US-035 每个身份一个本地库：打开时核对身份，换账号不混数据](../../../../requirements/stories/core/US-035-identity-bound-local-database.md)
- 平台能力：[US-306 工作树与提交操作](../../../../requirements/stories/collaboration/US-306-working-tree-commits.md)
