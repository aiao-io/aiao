---
id: ADMIN-US-244
title: 自助创建团队空间
status: Blocked
priority: High
epic: ADMIN-EPIC-007
created: 2026-11-29
updated: 2026-12-01
tags: [admin, space, team, quota, security, collaboration]
dependsOn: [ADMIN-US-220, ADMIN-US-241, ADMIN-US-243]
capabilities: []
---

# 用户故事：自助创建团队空间

> 2026-12-13 归档。D-25 废除空间，一个部署只有一个由部署方建立的共享工作台，不提供自助创建；代码里没有这条故事的实现。正文记录当时的设计。见 [D-25](../../decisions.md#d-25废除空间统一进共享工作台取消直接推送以压缩合并进入主干) 与 [D-38](../../decisions.md#d-38撤回受阻的五条故事并归档)。

## 作为/我想要/以便

**作为** 想和同事一起维护一份数据的登录用户
**我想要** 自己创建团队空间并选好修改怎样进入主干，建好就能邀请同事
**以便** 开始协作不用找运维跑初始化脚本

## 背景

- **不交付（2026-12-01）**：[D-25](../../decisions.md#d-25废除空间统一进共享工作台取消直接推送以压缩合并进入主干) 废除空间，一个部署只有一个共享工作台，由部署方经可信初始化建立，不提供自助创建（[C12](../../collaboration-contract.md#c12统一工作台主干写入与压缩合并)「一个工作台」）。产品负责人已于 2026-12-01 确认；本故事标 Blocked、不交付，编号不复用，下文保留作立项记录。主动退出与「退出之后仍至少有一名六项俱全的有效成员」并入 [ADMIN-US-272](../../stories/collaboration/ADMIN-US-272-leave-space-succession.md)，受邀人的默认角色归 [ADMIN-US-245](../../stories/collaboration/ADMIN-US-245-role-based-invite-landing-card.md)。处置见[统一工作台改动清单](../../plans/unified-workbench-tasks.md)。
- 交付阶段：阶段 3，顺序与出口见[计划](../../plans/sync-workbench-redesign-tasks.md#分阶段交付)；归属 [ADMIN-EPIC-007](../../epics/ADMIN-EPIC-007.md)。阶段 3 的出口之一是「新账号不经运维完成创建空间 → 邀请 → 对方加入；自助建空间通过安全评审」，其中邀请与加入归 [ADMIN-US-245](../../stories/collaboration/ADMIN-US-245-role-based-invite-landing-card.md)。空间建好之后的改名、归档与恢复归 [ADMIN-US-271](ADMIN-US-271-space-rename-archive-restore.md)，成员退出与接任归 [ADMIN-US-272](../../stories/collaboration/ADMIN-US-272-leave-space-succession.md)，三条同在阶段 3、各自交付，出口里的「新账号自助建空间」与「通过安全评审」只靠本故事。
- 现状：空间只能由运维创建。部署期命令行 `server/bootstrap.ts`（协作包 `rxdb-admin-template/packages/collaboration/src/` 下，本节其余路径同此前缀）以迁移所有者的连接调用 `CollaborationRepository.initialize()`，一个事务写下治理行、第一版审批策略、数据模式、初始管理员、主干起点、主干头与版本行。命令入口用的专用数据库角色 `admin_collaboration` 对治理行、主干头投影与版本行都没有 INSERT 权限（迁移 `202611180001_service_role.sql`），浏览器没有任何创建入口。没有空间的账号登录后只看到「暂无可访问团队，请接受邀请。登录不会自动成为管理员。」（`client/team-picker.ts`）。
- 为什么要变：阶段 1～2 的空间靠种子或脚本预置，新账号没有空间可进。[D-21](../../decisions.md) 决定自助创建走窄口径：只新增一条定义者函数，负责专用角色做不了的三处插入，并在函数内强制每个账号的上限与幂等；其余初始化行仍由引擎以专用角色写入；可信初始化脚本保留。契约 C01、C06、C08、C10 的对应修订见[共享契约的下一版规则](../../collaboration-contract.md#下一版规则)。这是对「专用角色不能新建工作区」这一最小权限设计的一次有意放宽，须单独通过安全评审（AC#9）。
- 承接的旧验收：ADMIN-US-202 AC#2（无团队只能等待邀请）。它的「显示可访问的空间」由 [ADMIN-US-237](../../stories/collaboration/ADMIN-US-237-space-switcher-routes-restore.md) 接替，本故事只给「无空间」增加自助创建这条路；「不自动成为管理员、不进入别人的数据」继续成立。ADMIN-US-202 AC#10、AC#11 的可信初始化入口保留。[ADMIN-US-220](../../stories/collaboration/ADMIN-US-220-supabase-only-deployment.md) AC#4 的专用角色权限清单因本故事更新后复验。旧故事保持 Done 留档，本故事交付时在对应旧 AC 旁注明接替关系。

## 范围边界

### In Scope

- 创建向导：名称、「几个人一起用」、按人数预选并可改的主干保护，只给直接推送与需要审核两档（多级审批建好后在设置页配置）；创建者成为管理员并直接进入空的空间；选需要审核时，结果提示写明还要邀请能批准的人，「邀请成员」直接打开邀请表单的角色下拉
- 空间标识由服务端分配：创建命令只收名称、主干保护档位与幂等键，空间标识由建空间函数生成 UUID，带了空间标识即拒绝；种子、E2E 夹具与部署初始化走可信初始化路径，不经自助命令
- 每个账号可自助创建的团队空间数上限：默认 5 个，由部署者配置，在数据库函数内强制；按累计自助创建数计，已归档、已移交或已退出的都计入，名额不释放（D-21）；达到上限时创建入口保留、停用并写明已创建数、上限与「需要更多时请部署方调高上限」；上限为 0 时不出现创建入口
- 创建只接受认证服务确认过邮箱、且未被封禁的账号；离线、回执丢失后重试、未保存输入、名称不合格各有明确结果
- 名称不要求唯一；同名的空间在切换器与空间列表页里附空间标识的前 8 个字符区分
- 安全负例：绕过界面直接写表、直接调用函数、越过上限、在请求里自带空间标识、未验证邮箱、已封禁的账号
- 安全评审：建空间函数与 ADMIN-US-245 的邀请预览函数、拒绝邀请命令同批评审，结论写进验证记录
- 自助创建的空间与可信初始化脚本创建的空间结构与行为一致

### Out of Scope

- 组织层级、跨空间共享与计费：不在本轮（Epic 007 非目标）
- 永久删除空间：不在本轮；契约 C08 规定不提供
- 空间改名、归档与恢复：[ADMIN-US-271](ADMIN-US-271-space-rename-archive-restore.md)
- 成员退出与接任：[ADMIN-US-272](../../stories/collaboration/ADMIN-US-272-leave-space-succession.md)
- 个人空间的自动创建：[ADMIN-US-266](ADMIN-US-266-personal-space.md)，它复用本故事的建空间函数
- 邀请成员与受邀加入：[ADMIN-US-245](../../stories/collaboration/ADMIN-US-245-role-based-invite-landing-card.md)；本故事只在创建成功的提示里给出邀请入口
- 空间切换器、空间路由与无权访问页本身：[ADMIN-US-237](../../stories/collaboration/ADMIN-US-237-space-switcher-routes-restore.md)；本故事在切换器里增加「创建团队空间…」入口与同名空间的区分
- 没有空间时的引导页与空的空间的空态：[ADMIN-US-240](../../stories/collaboration/ADMIN-US-240-first-use-guidance-empty-states.md)；本故事提供它要读的「自助创建是否开放、已创建数与上限」
- 空间设置页本身与创建之后修改主干保护：[ADMIN-US-243](../../stories/collaboration/ADMIN-US-243-space-settings-protection-stages.md)
- 需要审核的空间里没有人能批准时，变更请求页上的说明与出路：[ADMIN-US-263](../../stories/collaboration/ADMIN-US-263-single-screen-review-merge-checklist.md)（阶段 6）；本故事只在创建成功的提示里写明
- 审计页与事件的可读句式：[ADMIN-US-259](../../stories/collaboration/ADMIN-US-259-space-audit-log.md)；本故事只在现有的审计动作标签里补创建的名称
- 每个空间的版本数与存储配额：[ADMIN-US-248](../../stories/collaboration/ADMIN-US-248-space-scale-quota-retention.md)
- 注册限制与反滥用：不在本轮；部署者可以把上限设为 0 关闭自助创建

### 前置的平台能力

- 不依赖平台新能力。平台的团队成员与邀请能力（[US-239](../../../../requirements/stories/adapter/US-239-supabase-team-membership-realtime.md)）仍是 Backlog，继续用产品私有的协作服务端。

## 验收标准

| #   | 前置条件                                                                                                                                                                      | 操作                                                                                                                                                                                                                                                                 | 预期结果                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | 状态 |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 在线；账号甲刚用邮箱验证码登录，没有任何团队空间；账号乙已登录，也没有团队空间                                                                                                | 甲在空间切换器底部点「创建团队空间…」，填名称「市场部」；对「几个人一起用」先选「1～2 人」，再改选「3 人及以上」，然后把主干保护手动改回「直接推送」，快速连点两次创建。之后乙创建「设计组」，保留「3 人及以上」预选的需要审核，创建成功后点结果提示里的「邀请成员」 | 主干保护只有直接推送与需要审核两档，各有一句说明；选「1～2 人」时预选直接推送，选「3 人及以上」时预选需要审核，手动改过之后以所选为准。第一次点击之后到回执返回之前「创建」按钮停用，连点只发出一个创建请求。创建成功后甲直接进入「市场部」：数据页没有任何记录，切换器里只列出一个「市场部」且甲的角色是管理员，甲的已创建数为 1，空间设置显示主干保护为直接推送，审计里有一条甲创建空间的条目，动作显示为可读名称，详情带所选的主干保护，结果提示给出「邀请成员」入口。乙的切换器里没有「市场部」，乙直接打开它的地址得到无权访问页。乙进入「设计组」后的结果提示另有一句：空间里还没有能批准你修改的人，至少再邀请一名审核者、合并者或管理员，你自己发起的变更请求才有人能批准；点「邀请成员」打开邀请表单，焦点落在角色下拉上。甲在「市场部」的结果提示没有这一句 | ⬜   |
| 2   | 每个账号的上限为默认的 5 个；甲已自助创建 4 个团队空间，其中 1 个甲已被另一名管理员改为编辑者；另有 1 个由可信初始化脚本创建、甲担任管理员的空间。另有一个把上限设为 0 的部署 | 甲在两个标签页的向导里同时各点一次创建，随后再展开空间切换器；在上限为 0 的部署上，已登录的账号丙展开空间切换器                                                                                                                                                      | 同时发出的两次只有一次成功；另一次被拒，写明已创建 5 个、上限 5 个，被拒的请求不留下任何空间。之后甲的「创建团队空间…」保留、可聚焦但停用，写明已达上限 5 个、需要更多时请部署方调高上限。甲已不是管理员的那个空间计入已创建数，脚本创建的空间不计入。上限为 0 的部署上，丙的切换器里没有「创建团队空间…」                                                                                                                                                                                                                                                                                                                                                                                                                                                            | ⬜   |
| 3   | 设备离线                                                                                                                                                                      | 查看切换器里的「创建团队空间…」                                                                                                                                                                                                                                      | 入口保留、可聚焦但停用，写明需要联网；不留下待确认的请求                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | ⬜   |
| 4   | 甲的创建请求已发出但回执丢失                                                                                                                                                  | 在向导里点「重试」；另做一次：不点重试，直接关闭向导，之后在线展开切换器                                                                                                                                                                                             | 向导不显示成功，写明结果未确认并给出「重试」；重试复用原请求，得到同一个空间，切换器里只有一个「市场部」，已创建数只加 1。直接关闭向导时不留待确认记录：已建成的空间在下一次在线读取切换器时出现，已创建数同样只加 1                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | ⬜   |
| 5   | 当前页面的表单有未保存输入；另有三种名称：空、只有空白、超过 64 个字符；甲已有一个「市场部」                                                                                  | 点「创建团队空间…」填好后点创建；分别以三种名称点创建；再创建一个名为「市场部」的空间                                                                                                                                                                                | 未保存输入：创建被拦下并定位到表单，空间未建。三种名称：向导内写明原因，不发请求。同名：创建成功；切换器与空间列表页里两个「市场部」都在名称后附空间标识的前 8 个字符，可以区分                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | ⬜   |
| 6   | ADMIN-US-225 预置的角色账号                                                                                                                                                   | 以各账号的有效会话绕过界面直接请求：向工作区表、主干头与版本行插入或改写；直接调用建空间的数据库函数                                                                                                                                                                 | 全部被拒，数据库里没有新增或改动的行；协作专用数据库角色自己仍不能直接插入工作区行、主干头与版本行，只能经建空间函数；authenticated 与 anon 不能执行建空间函数                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | ⬜   |
| 7   | 甲已达上限；乙未达上限                                                                                                                                                        | 甲调用创建；在创建请求里自带空间标识调用创建，一次取一个已存在空间的标识，一次取一个尚未使用的可读标识；认证服务未确认邮箱的会话、认证服务答复账号已封禁的会话各调用一次创建；乙用甲用过的幂等键调用创建                                                             | 前四类请求全部被拒，数据库里没有新增的行。自带空间标识的两次请求得到同一种拒绝（请求字段不合法），与该标识是否存在无关；自助创建的空间标识只能由服务端生成，调用方无法指定。乙用甲的幂等键得到一个新的空间，不是甲的空间，返回内容也看不出这个键被别人用过。新建的空间主干为空，创建路径不写入任何业务数据                                                                                                                                                                                                                                                                                                                                                                                                                                                            | ⬜   |
| 8   | 两个主干保护相同的空间：一个由可信初始化脚本创建，一个自助创建                                                                                                                | 比对两个空间在服务端的初始结构；在两个空间各跑同一份用例：邀请、保存、推送、合并、拉取                                                                                                                                                                               | 两个空间的初始结构逐项一致：管理员的六项权限、空的主干与起点、第一版主干保护与数据模式、工作区版本行（`revision` 为 0、`audit_count` 为 1）；差别只有空间标识与名称、脚本的初始化密钥或自助创建的创建者与幂等键，以及创建这条审计的动作名。两个空间的行为一致                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | ⬜   |
| 9   | 建空间函数、创建命令与已创建数读取函数都已实现                                                                                                                                | 按仓库的评审规则对技术笔记「安全评审」所列范围逐项评审，与 ADMIN-US-245 的两项同批                                                                                                                                                                                   | 每一项都有结论；发现的问题都已登记为仓库根 `requirements/reviews/admin-collaboration/` 下的 review 并已 Resolved；评审范围、所评提交与逐项结论（含「通过」）写进验证记录 `rxdb-admin-template/requirements/plans/space-self-serve-security-review.md`，本故事的验收证据链接到它                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | ⬜   |
| 10  | 三端（Angular / React / Vue）；ADMIN-US-225 预置的角色账号                                                                                                                    | 运行同一份用例：创建向导的两档与缺人提示、上限与上限为 0、离线与重试、未保存输入与名称规则、同名区分、绕过界面的负例                                                                                                                                                 | 结果、文案与 testid 一致，任一端缺入口即失败                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | ⬜   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：尚未实现。交付时按 AC 编号补测试文件与复验命令，三端各有同层证据；AC#9 链接安全评审的验证记录。安全评审未通过（有未关闭的发现）不合入。

## 技术笔记

未带前缀的路径相对协作包源码 `rxdb-admin-template/packages/collaboration/src/`；以 `rxdb-admin-template/` 开头的是仓库根路径。

- **窄口径的边界**。专用角色今天缺的恰好是三处 INSERT：`admin_private.workspaces`、`public.admin_shared`、`public.admin_workspace_versions`；成员、策略、数据模式、版本、引用与审计它都能插入（`202611180001_service_role.sql`）。新迁移只加一条定义者函数补这三处，不给专用角色任何新的表级 INSERT。函数 `SECURITY DEFINER`、`SET search_path = ''`，收回 PUBLIC、anon、authenticated 的执行权，只授给 `admin_collaboration`；浏览器经 PostgREST 调不到它。
- **空间标识由函数分配，不由调用方给出**。客户端任选标识时，「创建成功」与「被拒」本身就暴露一个可猜的标识（例如可信初始化常用的 `acme`）是否已被占用，统一拒绝文案也消除不了这个差别；普通用户还能抢先建出部署方日后要用可信初始化建的标识，初始化随后因「初始化参数与已有团队归属不一致」失败（`server/repository.ts` 的 `initialize()`）。所以自助创建与个人空间的标识一律由函数生成，请求里只有幂等键；可信初始化仍由部署方指定标识，行为不变。开发种子（`scripts/dev/prepare.mjs`）与 E2E 夹具（`packages/collaboration/scripts/e2e-fixtures.mjs`）今天都以迁移所有者的连接调 `CollaborationRepository.initialize()`，属于可信初始化路径，继续指定标识，不经自助命令。
- **函数内做的事**，按顺序：
  1. 校验入参：幂等键符合命令标识规则（`server/input.ts` 的 `id`：字母、数字、下划线与连字符，1～128 位）；名称符合下文的名称规则；应用标识由命令入口取部署值传入，不来自请求。函数没有空间标识入参。
  2. 按创建者取事务级咨询锁，同一账号的并发创建串行执行。
  3. 幂等：按（创建者、幂等键）查治理行，已有就返回那个空间的标识，不再插入，也不比对名称与档位（客户端重试只复用原请求）。幂等键只在同一创建者内有意义：别的账号用同一个键得到的是它自己的新空间，看不出这个键被用过。（创建者、幂等键）上建部分唯一索引，作为咨询锁之外的第二道保证。
  4. 上限：统计该创建者累计自助创建的团队空间数（含已归档的，以及创建者后来已退出或已不是管理员的），达到上限即拒绝。名额不因归档、移交或退出释放（D-21）：上限防的是一个账号不断建空间，不是同时在用的个数，本轮也没有永久删除可以回收。上限存放在只有迁移所有者能改的位置，由函数自己读取，不由调用方传入；为 0 即关闭自助创建。
  5. 生成空间标识：`gen_random_uuid()` 的文本形式（36 位，只含十六进制字符与连字符），满足命令标识规则与表上的 `workspaces_topic_safe` 约束。
  6. 插入治理行（空间标识、名称、创建者、幂等键、数据模式版本、策略版本）、主干头投影（初值为传入的起点版本标识）与版本行，返回空间标识。
- **命令入口怎么接**。`server/handler.ts` 的 `route()` 今天只认 `POST /workspaces/:teamId/:appId/commands`，`server/service.ts` 的 `runCommand()` 在工作区不存在时一律 `forbidden`。创建不走这条路径：新增 `POST /spaces`，请求体是创建命令，只有名称、主干保护档位与 `operationId` 三个字段（ADMIN-US-266 再加空间类型），不带空间标识与应用标识；带了即按「请求字段不合法」拒绝（`server/input.ts` 的 `object()` 今天就拒绝未登记的字段）。`operationId` 就是幂等键，向导在每次点创建时生成（`crypto.randomUUID()`），重试时复用；请求发出后到回执返回之前，向导停用「创建」并忽略重复提交（连点、表单回车），免得一次填写铸出两个幂等键、建出两个同名空间（AC#1）；结果返回服务端分配的空间标识与部署的应用标识，客户端据此进入新空间。处理分三步：
  1. 邮箱确认：本地验签得到的身份 `verified` 恒为 true（`server/identity.ts` 的 `checkClaims()`），只证明会话有效。创建与接受邀请一样先走 `identities.confirm()`，用调用者自己的令牌向 Auth 确认邮箱已验证，不用 service role；同时核对应答里的 `banned_until`，晚于当前时间即按账号已封禁拒绝（D-21）。
  2. 应用标识与数据模式清单由部署给出，不由浏览器指定：`rxdb-admin-template/packages/collaboration/scripts/build-edge.mjs` 今天不打包清单，`server/bootstrap.ts` 从 `ADMIN_SCHEMA_FILE` 读文件。改为清单与应用标识随函数打包（Node 入口从环境读同一份），创建命令一律用部署的应用标识，浏览器无从指定；应用标识经 `GET /config` 下发给浏览器。装配结果经 `server/runtime.ts` 放进 `EngineOptions`（`server/engine.ts`，今天只有 `checks` 一项，增加部署清单与应用标识两项）：创建命令用它写第一版数据模式；[ADMIN-US-246](../../stories/collaboration/ADMIN-US-246-entity-space-declaration-schema-rollout.md) 的部署登记与客户端判定比较的也是这一份清单，测试照旧经 `EngineOptions` 注入夹具清单。
  3. `server/repository.ts` 增加创建方法：一个事务里先用 `server/engine.ts` 的 `rootCommit()` 生成起点版本，以它的标识调建空间函数，取得空间标识（幂等命中时直接返回既有空间，不写其余各行）；再以这个空间标识与起点版本调 `bootstrap()`（它今天在内部生成起点，改为可接收外部传入的起点），复用 `create()` 里其余各行的写入。`server/engine.ts` 的 `bootstrap()` 今天把策略写死为一个审核阶段、审计动作写死为 `bootstrap`，改为接收初始阶段与审计动作：可信初始化仍为 `bootstrap`，自助创建取创建命令的类型名（与其余命令同样以命令类型为审计动作，ADMIN-US-259 的完备性测试从命令清单即可取到）。初始阶段取 [ADMIN-US-243](../../stories/collaboration/ADMIN-US-243-space-settings-protection-stages.md) 新增的 `protection.ts` 里的 `stagesFor()`：直接推送为空数组，需要审核为与今天默认策略逐字相同的一个阶段。两条路径共用同一段建行代码，初始行逐项相同（工作区版本行的 `revision` 为 0、`audit_count` 为 1），AC#8 的结构比对据此成立。
- **数据模式清单在阶段 3～7 之间不变**。从本故事起新建的空间取随函数打包的清单，存量空间停在各自已登记的那一份，而面向全部空间的部署登记与不一致提示要到 ADMIN-US-246（阶段 7）才有。所以 246 交付之前不变更数据模式清单（计划「阶段 3」），两类空间的数据模式因此一致；需要变更时先交付 246 的部署登记。
- **向导的两档**。向导只提供直接推送与需要审核两档：多级审批没有规范形态（`stagesFor()` 不给它默认阶段），要逐阶段配置，创建后到 ADMIN-US-243 的设置页修改。按人数预选：1～2 人为直接推送，3 人及以上为需要审核（C10）；用户手动改选后不再随人数跳动。创建命令只接收档位，服务端按 `stagesFor()` 展开，不接收浏览器拼出的阶段配置；单测断言两档各自的 `protectionOf(stagesFor(档))` 等于该档，设置页与审计显示的档位因此与向导所选一致。
- **需要审核一档的缺人提示**。需要审核的默认策略是一个阶段、所需 1 人、不限名单（`server/engine.ts` 的 `bootstrap()`），作者不能审核自己的变更请求（`server/governance.ts` 的 `review()`）。刚建好的空间只有创建者一人，ADMIN-US-245 给需要审核空间的受邀默认角色又是编辑者（没有 review），所以不提示的话，创建者第一次送审就没有人能批准，而变更请求页上的缺人说明与出路要到 ADMIN-US-263（阶段 6）才有，ADMIN-US-243 设置页的「恰好等于所需人数」提示创建者也不会去看。条件只看所选档位，不另读成员：选需要审核时，创建成功的结果提示加一句「空间里还没有能批准你修改的人，至少再邀请一名审核者、合并者或管理员，你自己发起的变更请求才有人能批准」（三个角色都持有 review，C08）；直接推送一档没有这一句。提示里的「邀请成员」打开 ADMIN-US-245 的邀请表单并把焦点放在角色下拉上，默认角色仍按 245 的规则给出，本故事不改。阶段 3～5 之间关掉提示之后只剩设置页的提示，变更请求页上没有第二处说明，这一段空档登记在计划的「分阶段与过渡」。
- **幂等不靠回执**。创建的重试由函数按（创建者、幂等键）返回既有空间，不写 `admin_private.operations`，与 `initialize()` 的做法一致。脚本创建的空间没有创建者记录，不计入任何账号的上限。回执丢失后用户不点「重试」而直接关闭向导时，不留待确认记录：已建成的空间在下一次在线读取切换器时出现，没有建成则不出现。
- **治理行的新列与列级授权**。新列：创建者、创建幂等键，只有函数读写，不授予专用角色。空间状态列（已归档）由 [ADMIN-US-271](ADMIN-US-271-space-rename-archive-restore.md) 加。迁移幂等、可重复执行，登记到 `rxdb-admin-template/deploy/migrations.json`；`rxdb-admin-template:migration-check` 的目录快照与 `server/service-role.integration.spec.ts` 的权限断言同批更新（ADMIN-US-220 AC#4、ADMIN-US-217 AC#1 复验）。
- **已创建数与上限的读取**。新增一个只读函数，返回调用者自己的已创建数与上限，只授给 authenticated；切换器的创建入口、向导与 ADMIN-US-240 的引导页读它：上限为 0 时不出现创建入口，已达上限时入口保留、停用并写明已创建数、上限与「需要更多时请部署方调高上限」（部署者改函数读取的那项设置即可，手册写明做法）。它不返回别人的任何信息。离线时不读，入口按离线规则停用。创建成功后，客户端把新空间写进 ADMIN-US-237 的切换器缓存（`client/space-directory.ts`）并重读已创建数，不等下一次展开切换器。
- **名称规则**。去掉首尾空白后 1～64 个字符，不要求唯一，向导、ADMIN-US-271 的改名与服务端用同一个校验函数。`server/input.ts` 现有的 `label` 只要求非空、不超过 10000 个字符，创建与改名命令另用这条规则；可信初始化脚本不受此限。同一账号能看到的空间里有同名的几项时，切换器与空间列表页在这几项的名称后以次要样式附空间标识的前 8 个字符（UUID 的前 8 位在一个账号的空间里足以区分；可信初始化的可读标识原样显示前 8 个字符）；名称不重复时不显示。
- **入口的登记**。创建团队空间是账号级入口，不属于任何空间，不进 ADMIN-US-242 的功能权限表，开放与否由已创建数与上限决定；入口在 ADMIN-US-237 的切换器底部与 ADMIN-US-240 的引导页。ADMIN-US-259（阶段 5）交付前，审计仍是现有的折叠表：创建这个新动作的名称补进 `client/pr-view.ts` 的 `auditLabels`，否则表里显示内部动作名；259 交付时并入它的事件文案登记表。
- **安全评审**。范围：建空间函数的输入校验、搜索路径与执行权；上限与并发；幂等键按创建者隔离与空间标识由服务端分配（请求里不接受标识，因而没有可猜标识的存在性差别，也抢注不到可信初始化要用的标识）；治理行的列级授权增量（创建者与幂等键两列）；邮箱确认与 `banned_until` 的核对；已创建数读取函数。同批评审 ADMIN-US-245 对非成员开放的读写面：邀请预览函数（第一个对非成员开放的读面），以及拒绝邀请命令（与接受邀请一样免去 `server/engine.ts` 的 `plan()`、`execute()` 里「先有 read」的检查，重放也绕开 `receipt()`），评审它免 read 检查的范围、身份与令牌核对、重放语义。按仓库的评审规则进行：发现的问题登记在仓库根 `requirements/reviews/admin-collaboration/`，按规则 Resolved 后才算关闭；评审规则不为「没有发现」建文件，所以评审范围、所评提交与逐项结论（含「通过」）写进验证记录 `rxdb-admin-template/requirements/plans/space-self-serve-security-review.md`（新增，在 `plans/README.md` 登记），本故事、ADMIN-US-245 与 ADMIN-US-271 的验收证据都链接它。有未关闭的发现不合入。
- **邮箱未验证与账号已封禁的用例层级**。产品只有邮箱验证码登录，界面上到不了「会话有效但邮箱未确认」的状态；封禁之前签发的访问令牌在过期前调用认证服务的用户接口仍返回 200，只在应答里带 `banned_until`，所以建空间函数除了看邮箱已确认，还要看 `banned_until` 是否晚于当前时间（D-21）。AC#7 的这两项都在命令契约测试里注入认证服务的应答来验证（`server/contract.integration.spec.ts`，Node 与 Edge 两个入口各跑一遍）。
- **三端对称**。向导是协作包的一份原生 DOM（`client/elements.ts` 的 `modal()`），由 ADMIN-US-237 的切换器与 ADMIN-US-240 的引导页调用；创建成功之后的跳转由三端各自的路由响应内核的同名事件，事件名与载荷进对称性测试。文案进 `messages.ts` 的词条目录。
- **testid**（登记进 ADMIN-US-227 的契约）：切换器里的 `space-create`（停用时带 `data-disabled-reason`：`offline`、`limit`）；向导 `space-create-wizard`，内含 `space-create-name`、`space-create-size`（「几个人一起用」）、`space-create-protection`（带 `data-level`）、`space-create-submit`、`space-create-retry`，以及结果提示里的 `space-create-invite` 与需要审核一档的缺人提示 `space-create-reviewer-hint`；同名空间名称后的标识片段 `space-name-disambiguator`。
- **用例账号**。没有任何空间的新账号与邮箱不匹配的账号取 [ADMIN-US-225](../../stories/collaboration/ADMIN-US-225-fullstack-acceptance-base-evidence-continuity.md) 角色夹具的追加账号。上限为 0 的部署在同一基座上构造：夹具服务今天已经用迁移所有者的连接建空间与清理（`rxdb-admin-template/packages/collaboration/scripts/browser-server.mjs` 把基于它的 `CollaborationRepository` 交给同目录 `e2e-fixtures.mjs` 的 `fixtureService()`），本故事加一条改写上限设置的夹具路由，走同一连接，用例结束时还原，不另起一套栈。AC#2 里甲「已不是管理员」的空间由用例以另一名管理员的会话调用改角色命令构造。
- **与 ADMIN-US-266 的衔接**。阶段 8 由 [ADMIN-US-266](ADMIN-US-266-personal-space.md) 给同一条建空间函数加类型入参、类型列与按创建者的唯一约束；个人空间按创建者幂等、不计入团队空间上限，这几项由 266 实现并列入它追加的安全评审。个人空间的标识同样由函数生成，请求里没有空间标识可以忽略，也就没有可被别人抢先建出的个人空间标识。本故事不建类型列，上限只统计自助创建的团队空间；函数留出的衔接点是创建者列、由函数分配标识、`bootstrap()` 的初始阶段、起点版本与审计动作入参。

## 实现文件

- `rxdb-admin-template/supabase/migrations/` —— 新增一条迁移（新增）：建空间函数（函数内生成空间标识）、上限设置、治理行的创建者与幂等键两列、（创建者、幂等键）的部分唯一索引、已创建数读取函数
- `rxdb-admin-template/deploy/migrations.json` —— 登记新迁移的回滚说明
- `rxdb-admin-template/deploy/scripts/migration-check.mjs` —— 目录快照纳入新函数的定义与授权
- `rxdb-admin-template/packages/collaboration/src/server/repository.ts` —— 增加自助创建方法：先生成起点版本、调函数取得空间标识，再写其余各行；`create()` 拆出三处插入之外的各行，两条路径共用
- `rxdb-admin-template/packages/collaboration/src/server/engine.ts` —— `bootstrap()` 接收初始审批阶段（取 `stagesFor()`）、审计动作与外部传入的起点版本；`EngineOptions` 增加部署清单与应用标识
- `rxdb-admin-template/packages/collaboration/src/server/handler.ts` —— 新增不带空间标识的 `POST /spaces`：创建命令走 `identities.confirm()` 并核对 `banned_until`，用部署的应用标识，结果返回服务端分配的空间标识；`GET /config` 带出应用标识
- `rxdb-admin-template/packages/collaboration/src/server/input.ts` —— 创建命令的字段规则：只有名称、档位与 `operationId`，带空间标识或应用标识即不合法；名称规则的校验函数（ADMIN-US-271 的改名共用）
- `rxdb-admin-template/packages/collaboration/src/server/runtime.ts` —— 装配随入口提供的应用标识与数据模式清单，放进 `EngineOptions` 交给引擎
- `rxdb-admin-template/packages/collaboration/src/server/bootstrap.ts` —— 可信初始化改用与自助创建相同的建行代码，行为不变
- `rxdb-admin-template/packages/collaboration/scripts/build-edge.mjs` —— 把数据模式清单与应用标识打进 Edge 产物
- `rxdb-admin-template/packages/collaboration/src/model.ts` —— `Command` 增加创建
- `rxdb-admin-template/packages/collaboration/src/reader.ts` —— 已创建数与上限的读取
- `rxdb-admin-template/packages/collaboration/src/client/api.ts` —— 增加创建方法，发到 `POST /spaces`，不带空间上下文，重试复用同一个 `operationId`
- `rxdb-admin-template/packages/collaboration/src/client/space-create.ts`（新增）—— 创建向导的原生 DOM
- `rxdb-admin-template/packages/collaboration/src/client/controller.ts` —— 创建并进入新空间、创建前的未保存输入拦截、结果不确定时的重试
- `rxdb-admin-template/packages/collaboration/src/client/pr-view.ts` —— `auditLabels` 补创建的名称（ADMIN-US-259 交付时并入登记表）
- `rxdb-admin-template/packages/collaboration/src/client/space-directory.ts`（由 ADMIN-US-237 新增）—— 创建成功后写入切换器缓存；同名空间的标识片段
- `rxdb-admin-template/packages/collaboration/src/messages.ts` —— 向导、拒绝原因与审计动作的词条
- `rxdb-admin-template/apps/react/src/app/app.tsx`、`rxdb-admin-template/apps/angular/src/app/app.ts`、`rxdb-admin-template/apps/vue/src/app/app-layout.vue` —— 响应「空间已创建」事件做路由跳转
- `rxdb-admin-template/packages/collaboration/src/server/engine.spec.ts` —— 创建命令的字段校验与 `bootstrap()` 的两档初始阶段
- `rxdb-admin-template/packages/collaboration/src/server/repository.integration.spec.ts` —— 上限、并发创建、幂等重试、两个账号用同一幂等键各得新空间、两种来源的初始行逐项比对
- `rxdb-admin-template/packages/collaboration/src/server/service-role.integration.spec.ts` —— 专用角色仍不能直接插入三张表，只能执行建空间函数；authenticated 与 anon 不能执行
- `rxdb-admin-template/packages/collaboration/src/server/contract.integration.spec.ts` —— 创建在 Node 与 Edge 入口结果一致，含邮箱未验证、账号已封禁与请求自带空间标识的拒绝
- `rxdb-admin-template/packages/collaboration/e2e/shell/`（由 ADMIN-US-225 新增的目录）—— 三端创建、上限、重试、同名区分与绕过界面的负例（新增）
- `rxdb-admin-template/packages/collaboration/scripts/e2e-fixtures.mjs` —— 改写每账号上限设置的夹具路由（构造上限为 0 的部署），用例结束时还原
- `rxdb-admin-template/requirements/plans/space-self-serve-security-review.md`（新增）、`rxdb-admin-template/requirements/plans/README.md` —— 安全评审的范围、所评提交与逐项结论，与登记
- `rxdb-admin-template/packages/collaboration/README.md`、`rxdb-admin-template/deploy/README.md` —— 专用角色权限清单、上限的配置与调高方法、自助创建与可信初始化并存的说明

## References

- [同步、空间与分支体验重做：方案与实施计划](../../plans/sync-workbench-redesign-tasks.md)
- [协作共享契约](../../collaboration-contract.md)：C01 的修订②④、C06 的补充③、C08「角色与权限」、C10「个人空间与默认值」
- [决策 D-14～D-24](../../decisions.md#d-14单一数据通道)：D-21；D-06 第 7 条（被 D-21 修订）
- [ADMIN-EPIC-007](../../epics/ADMIN-EPIC-007.md)
- 前置：[ADMIN-US-241 角色预设与成员管理](../../stories/collaboration/ADMIN-US-241-role-presets-member-management.md)（管理员角色常量）
- 前置：[ADMIN-US-243 主干保护：三档与审批阶段配置](../../stories/collaboration/ADMIN-US-243-space-settings-protection-stages.md)（三档主干保护、`stagesFor()`、设置页）
- 前置：[ADMIN-US-220 协作服务只部署 Supabase 即可运行](../../stories/collaboration/ADMIN-US-220-supabase-only-deployment.md)（专用角色与两个入口的契约测试）
- 同阶段：[ADMIN-US-245 邀请：按角色、落地卡片一键加入](../../stories/collaboration/ADMIN-US-245-role-based-invite-landing-card.md)（同批安全评审）、[ADMIN-US-271 空间改名、归档与恢复](ADMIN-US-271-space-rename-archive-restore.md)、[ADMIN-US-272 退出工作台与接任](../../stories/collaboration/ADMIN-US-272-leave-space-succession.md)、[ADMIN-US-240 首次使用引导与空态](../../stories/collaboration/ADMIN-US-240-first-use-guidance-empty-states.md)（读已创建数与上限）、[ADMIN-US-242 按角色显隐：菜单、路由、顶栏与页面入口同一口径](../../stories/collaboration/ADMIN-US-242-role-based-visibility.md)
- 前序阶段：[ADMIN-US-237 进入共享工作台、路由与上下文恢复](../../stories/collaboration/ADMIN-US-237-space-switcher-routes-restore.md)（切换器与缓存）、[ADMIN-US-227 同步工作台内核、三端同名绑定与顶栏同步组](../../stories/collaboration/ADMIN-US-227-sync-workbench-kernel-bindings-header.md)（testid 契约）、[ADMIN-US-225 三端全栈验收基座、角色预置账号与旧验收证据连续性](../../stories/collaboration/ADMIN-US-225-fullstack-acceptance-base-evidence-continuity.md)（追加账号）
- 后续：[ADMIN-US-266 个人空间：每个账号自带、推送即上云](ADMIN-US-266-personal-space.md)（复用建空间函数）、[ADMIN-US-259 审计日志](../../stories/collaboration/ADMIN-US-259-space-audit-log.md)（新事件的可读文案）、[ADMIN-US-246 实体接入工作台：声明、启动期校验与数据模式升级](../../stories/collaboration/ADMIN-US-246-entity-space-declaration-schema-rollout.md)（随函数打包的部署清单）、[ADMIN-US-263 审核一屏完成：合并条件清单、批准并合并与自动合并](../../stories/collaboration/ADMIN-US-263-single-screen-review-merge-checklist.md)（变更请求页上没有人能批准时的说明与出路）
- 旧故事：[ADMIN-US-202 团队邀请、成员与工作区选择](../../stories/collaboration/ADMIN-US-202-team-membership-workspace.md)（AC#2 增加自助路径；AC#10、AC#11 保留）
- 旧故事：[ADMIN-US-203 团队操作权限与服务端隔离](../../stories/collaboration/ADMIN-US-203-permission-server-isolation.md)（AC#5 直写一律拒绝，继续成立）
- 旧故事：[ADMIN-US-217 协作服务生产部署与运维闭环](../../stories/collaboration/ADMIN-US-217-production-deployment-operations.md)（迁移幂等与目录快照复验）
