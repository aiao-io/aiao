---
id: ADMIN-US-280
title: 读策略与授权函数同口径：邮箱未验证的成员读不到工作台数据
status: Done
priority: Medium
epic: ADMIN-EPIC-004
created: 2026-12-11
updated: 2026-12-24
tags: [admin, security, permission, supabase, collaboration]
dependsOn: [ADMIN-US-224]
capabilities: []
---

# 用户故事：读策略与授权函数同口径

## 作为/我想要/以便

**作为** 工作台管理员
**我想要** 服务端的读取判定与授权函数、引擎用同一个口径认成员：授权函数不认的账号，经只读投影、读取函数与私有频道也读不到工作台数据
**以便** 「这个人现在能不能读」只有一个答案，不会出现界面与命令都不认他、数据却读得到的情况

## 背景

- 来源：[D-36](../../decisions.md#d-36按实体定写入模式直写实体走日志同步公开商品对访客可读) 第 7 项，规则见[共享契约](../../collaboration-contract.md#c14写入模式直写实体与公开投影) C14「授权与分区」。产品负责人选了单独立故事：它改的是已交付的行为，单独评审，不并进混合写入的其他故事。归属 [ADMIN-EPIC-004](../../epics/ADMIN-EPIC-004.md)。
- 现状：授权函数 [`rx_caller_grants()`](../../../../packages/rx-collaboration/supabase/migrations/202611290001_team_grants.sql) 与引擎的 `authorize()` 都要求成员启用、带 read、邮箱已验证，[ADMIN-US-224](ADMIN-US-224-team-database-standard-grants.md) AC#7 逐项比对过。读取一侧的 [`can_read()`](../../../../packages/rx-collaboration/supabase/migrations/202611160001_collaboration.sql) 只看成员行（启用且带 read），不看邮箱验证；`can_manage()`、`can_read_topic()`、`admin_workspaces` 视图与邀请预览的函数直接读成员行的同一列。
- 实测（[验证记录](../../plans/mixed-write-verification.md#顺带发现的)）：邮箱未验证的成员调用授权函数得到空结果，经 REST 却读得到 `shared_records`。
- 登录门已经先挡了一道：全局会话以 `requireConfirmedEmail` 建平台会话层（[`session.ts`](../../../../packages/rx-collaboration/src/client/session.ts)），在线确认身份时邮箱未验证的会话被拒、本机会话清掉（[`supabase-session.ts`](../../../../packages/rx-adapter-supabase/src/session/supabase-session.ts)）。刷新、重开与令牌刷新都要重新确认，这样的会话留不住；邮箱验证码登录本身又会把邮箱标为已验证（Supabase Auth 校验邮箱验证码时会确认还没验证的用户），登录进来的就不再是未验证的账号。所以界面上「邮箱未验证的成员在工作台里」只有一种情形：会话确认时邮箱还是已验证的，之后才被改成未验证，而会话尚未重新确认。绕过界面直接拿令牌请求不受登录门约束，本故事收的是这一层。
- 迁移按文件逐个提交：[`applyMigrations()`](../../../../packages/rx-collaboration/src/server/migrate.ts) 逐个文件执行，每个文件自带事务。`can_read()` 定义在[首个迁移](../../../../packages/rx-collaboration/supabase/migrations/202611160001_collaboration.sql)里，`can_manage()` 与 `can_read_topic()` 定义在 [202611170004](../../../../packages/rx-collaboration/supabase/migrations/202611170004_supabase_native.sql) 里，`admin_workspaces` 视图先后在三个迁移里改写。每次发布都全量重跑迁移，只在末尾追加一个加固的迁移的话，重跑会先把判定换回宽松的版本并提交，到最后一个文件才重新收紧；中途失败就停在宽松的版本上。
- 这种账号很少见：登录走邮箱验证码，邀请只认已验证邮箱（契约 C01），成员都是验证过才加入的。所以这是口径收口，不是日常路径。
- 没有整条改写的已交付 AC。[ADMIN-US-203](ADMIN-US-203-permission-server-isolation.md) 与 [ADMIN-US-219](ADMIN-US-219-supabase-native-read-realtime.md) 的读取 AC 里，「成员」收紧为授权函数认的成员；交付时在[旧 AC 连续性对照表](../../ac-continuity.md)相应行的说明里写明。

## 范围边界

### In Scope

- 读取判定与授权函数同口径（成员启用、带 read、邮箱已验证）：覆盖 `can_read()`，以及迁移里直接读成员行来放行读取的每一处，逐处列出并处置
- 同口径核对：对 ADMIN-US-224 AC#7 的八类人，读取判定放行与授权函数交出这个工作台逐项一致
- 全量重跑不回退：旧迁移里定义或改写读取判定的语句不再覆盖加固后的版本，新迁移负责升级已有的库；重跑到任何一个文件、或在任何一个文件之后中止，判定都是加固后的版本
- 三端：重新确认身份（刷新、重开、令牌刷新）时会话层照旧拒绝邮箱未验证的会话、回到登录页，用验证码重新登录即重新验证；仍持有效会话而服务端已不授予查看权的，按失去查看权处理。不为了页面断言放松认证策略
- 新的幂等产品迁移，登记进 `supabase/migrations.json`
- 集成用例的夹具：读取判定查邮箱验证之后，临时库里的成员都要有已验证的用户行

### Out of Scope

- 专门的「邮箱未验证」提示页与重新验证的入口：出现真实用户踩到的信号时另立
- 邀请接受的校验（契约 C01 已要求已验证邮箱，不变）
- 引擎与授权函数：它们已经是这个口径，不改
- 直写表与公开投影的读策略：它们读分区函数，分区函数读授权函数，口径由 [ADMIN-US-281](ADMIN-US-281-mixed-install-set.md) 与 [ADMIN-US-284](ADMIN-US-284-direct-write-orders.md) 验收

## 验收标准

| #   | 前置条件                                                                                                                                                         | 操作                                                                                                                                                                                                                        | 预期结果                                                                                                                                                                                                                                   | 状态 |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---- |
| 1   | 工作台有管理员、编辑者、只读成员；另有一名成员的账号邮箱未验证，持有有效会话；另有一个登录的非成员                                                               | 邮箱未验证的成员经 REST 读 `shared_records` 与每一个 `admin_*` 投影，调用提交交换等读取函数，订阅工作台的私有频道                                                                                                           | 读取得到空结果或被拒，订阅被拒；与登录的非成员做同样操作的结果逐项相同                                                                                                                                                                     | ✅   |
| 2   | 同 AC#1 的前置                                                                                                                                                   | 管理员、编辑者、只读成员重复同样的读取与订阅                                                                                                                                                                                | 与改动前一致：读得到各自有权读的全部数据，订阅成功                                                                                                                                                                                         | ✅   |
| 3   | ADMIN-US-224 AC#7 的八类人（管理员、编辑者、审核者、只读者、被撤的、只有 edit 没有 read 的、邮箱未验证的、非成员）与两个工作台                                   | 逐人逐工作台比对：读取判定是否放行，授权函数是否交出这个工作台                                                                                                                                                              | 两者逐项一致，没有「授权函数不认、读取放行」或相反的组合                                                                                                                                                                                   | ✅   |
| 4   | 邮箱未验证的成员；随后他的邮箱通过验证，期间没有任何成员命令                                                                                                     | 验证前后各读一次                                                                                                                                                                                                            | 验证前读不到；验证后读得到，成员行、权限与授权代次都没有变化                                                                                                                                                                               | ✅   |
| 5   | 邮箱未验证的成员持有 manage                                                                                                                                      | 经 REST 读邀请记录                                                                                                                                                                                                          | 得到空，与登录的非成员相同                                                                                                                                                                                                                 | ✅   |
| 6   | 三端（Angular / React / Vue）；一名成员邮箱已验证时登录过，此设备有工作台副本；夹具随后把他的邮箱改成未验证                                                      | 运行同一份用例：联网刷新页面，再重开浏览器；随后用邮箱验证码重新登录                                                                                                                                                        | 刷新与重开都回到登录页、不恢复会话，不显示任何工作台数据，工作台副本按会话失效锁定（契约 C01）。验证码登录本身重新验证了邮箱：登录后回到工作台，成员行、权限与授权代次不变，副本解锁；三端结果、文案与 testid 一致                         | ✅   |
| 7   | 干净的库；另有一个没有认证服务的临时 PostgreSQL                                                                                                                  | 各连续执行两次产品迁移，前者再运行迁移核对                                                                                                                                                                                  | 两处的第二次都不报错、不产生结构变化；迁移核对确认读取判定的定义只有加固后的一份：旧迁移里没有任何语句把它换回只看成员行的版本                                                                                                             | ✅   |
| 8   | [ADMIN-US-248](ADMIN-US-248-space-scale-quota-retention.md) AC#1 的目标规模工作台                                                                                | 改动前后各运行一次它的规模基准，取拉取与首次载入两项                                                                                                                                                                        | 两项的实测值仍在 248 登记的预算内                                                                                                                                                                                                          | ✅   |
| 9   | 三端；两名成员邮箱已验证并已登录：一人打开过工作台，此设备有副本与未推送修改；另一人还没有进入过工作台。夹具随后把两人的邮箱改成未验证，会话仍有效、尚未重新确认 | 运行同一份用例：两人都不刷新，各触发一次工作台的读取（拉取，或打开实体页的地址）；查看页面与「此设备上的数据」；再刷新页面                                                                                                  | 读取被服务端按无权拒绝。打开过工作台的一人按失去查看权处理（契约 C12）：显示无权访问页，副本锁定，未推送修改保留；另一人停在「还不是成员」页。两人都看不到、导不出任何工作台数据；刷新之后按 AC#6 回到登录页；三端结果、文案与 testid 一致 | ✅   |
| 10  | 已装过本故事迁移的库；邮箱未验证的成员与邮箱已验证的只读成员；另开一条数据库连接                                                                                 | 全量重跑产品迁移：在每个定义或改写过读取判定的旧迁移文件提交之后暂停，由另一条连接以两人的身份各读一次主干记录、邀请记录与每个 `admin_*` 投影，并求私有频道的读取判定；另一轮在其中一个文件之后注入失败让重跑中止，再读一次 | 每个暂停点上与中止之后，邮箱未验证的成员都读不到、频道判定为拒绝；只读成员读到的内容与频道判定前后不变；中止之后库里的读取判定仍是加固后的版本                                                                                             | ✅   |
| 11  | 工作台里每个只读投影都有多行；宿主的准入函数换成会计数的版本                                                                                                     | 成员与登录的非成员各读一遍每个投影，以及带行级策略的产品表                                                                                                                                                                  | 问宿主的次数与行数无关：投影每被读一次就问一次，不论是谁、读到几行（带总数的读取与审核收件箱各两次）；带行级策略的产品表读得到行才问，也只问一次。读得到的行与改动前逐项相同                                                               | ✅   |
| 12  | 宿主的准入函数答 `NULL`（例如宿主的账号表里没有这一行），或者抛错                                                                                                | 成员读每个投影、调用每个读取函数                                                                                                                                                                                            | 与答 `false` 相同：什么都读不到，也不报错；个人分区不受影响，错误写进数据库日志                                                                                                                                                            | ✅   |
| 13  | 登录的非成员                                                                                                                                                     | 读每个投影时带上会报错的筛选（以反斜杠结尾的 `LIKE`），试探别人的数据里有没有某段文字                                                                                                                                       | 命中与不命中都只得到空，报错与否不透露有没有这样的行；审计投影由热表与归档表合成，同样如此                                                                                                                                                 | ✅   |
| 14  | 只在别的工作台里的成员、登录的非成员、被宿主拒绝的成员；宿主的准入函数会抛错                                                                                     | 读每个投影、带行级策略的产品表与平台的引用视图，也把它们嵌在一起读，用筛选试探有没有某一行                                                                                                                                  | 命中与不命中都得到空，不报错；用哪一列筛选、规划器选哪种扫描与联接都一样。只读一个投影时，问宿主的次数也相同。读产品表或嵌在一起读时次数可能不同，宿主很慢就能从用时看出来，README 要求它要快                                              | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据（分支 `claude/rx-admin-template-features-43826c`；实现提交 `b2342c589`、`44d31746e`、`88ee5d542`，AC#6 的副本锁定 `fd4054799`、`691eb00a8`、`8458ed322`，用例补齐 `abb812925`、`56dbcc9b1`；截至 `8458ed322`）：

- 实现：走技术笔记的第一种做法。`admin_private.caller_verified()` 定义在首个迁移 [`202611160001_collaboration.sql`](../../../../packages/rx-collaboration/supabase/migrations/202611160001_collaboration.sql)，加固版本直接写在定义读取判定的六个旧迁移里；新迁移 [`202612130280_read_policy_verified.sql`](../../../../packages/rx-collaboration/supabase/migrations/202612130280_read_policy_verified.sql) 只做核对（`admin_private.unverified_read_paths()`），已登记进 [`supabase/migrations.json`](../../../../packages/rx-collaboration/supabase/migrations.json)。迁移核对 [`migration-check.mjs`](../../../deploy/scripts/migration-check.mjs) 加了 `readChecksVerifyEmail`。临时库的成员行由共用夹具 [`test-database.testing.ts`](../../../../packages/rx-collaboration/src/server/test-database.testing.ts) 的 `registerUsers()` 补齐已验证的用户行。AC#6 的副本锁定在客户端：冷启动没有确认出本机记下的账号时，会话层锁定这个账号在此设备上的分支记录；联网读到工作台的团队页之后，控制器按读取发出之前的锁定戳解锁整个工作台，做法见技术笔记「AC#6 的副本锁定」。
- 各层的运行情况：单元用例随 `rx-collaboration:test` 跑，`8458ed322` 上 PR CI 的单元任务（`ci / test (admin-collaboration +28)`）通过。集成用例需要 Docker，`rx-collaboration:test-integration` 在本地与 `8458ed322` 上 PR CI 的「test (integration)」任务都跑通。`8458ed322` 之后产品代码没有改动（之后的提交只改了文档、CI 的分片安排与 bom 的 spec-typecheck 配置）；全栈 e2e（项目 `rx-admin-template-fullstack-e2e`）与 gate 的三端比对（`framework-parity.mjs`）在 `3df7946f8` 上 PR CI 的运行 [49127494951](https://github.com/aiao-io/aiao/actions/runs/49127494951) 里全部通过，下面引用的 e2e 用例在所列的每个 Playwright 项目里都通过。部署验收「Admin deploy acceptance」在 `8458ed322` 上的运行 [49111420981](https://github.com/aiao-io/aiao/actions/runs/49111420981) 九步全部成功。
- AC#3、AC#4、AC#10 ✅（集成与单元，与故事写的层级相同）：
  - AC#3：集成 [`read-policy.integration.spec.ts`](../../../../packages/rx-collaboration/src/server/read-policy.integration.spec.ts) 的「can_read、频道判定与工作区投影放行 ⇔ 授权函数交出这个工作台」。八类人在这个文件里按 ADMIN-US-224 AC#7 重建，两个工作台。
  - AC#4：集成，同一文件的「验证前读不到；验证后读得到，成员行、权限与授权代次都没有变化」。
  - AC#10：集成，同一文件的「在每个定义读取判定的文件提交之后暂停：另一条连接上邮箱未验证的成员读不到、频道判定拒绝，只读成员读到的不变；中途中止之后同样」与「至少覆盖首个迁移、202611170004 与 admin_workspaces 的三处定义」。静态一半是单元 [`read-policy-migrations.spec.ts`](../../../../packages/rx-collaboration/tests/read-policy-migrations.spec.ts) 的「每一处定义都核对邮箱验证，没有只看成员行的旧写法」与「邮箱验证的判定定义在首个迁移里、早于第一处引用」。
- AC#7 ✅（集成、单元与部署验收）：没有认证服务的临时 PostgreSQL 是集成，同一集成文件的「auth.users 没有邮箱验证列：连续安装两次不报错、结构不变；读取判定只有加固后的一份」；静态一半是 AC#10 的两条单元用例。干净的库是部署验收：运行 [49111420981](https://github.com/aiao-io/aiao/actions/runs/49111420981) 第 1 步 `migration-check` 在干净栈上首次安装、再走一遍安装步骤，`secondRunSucceeded`、`fullDumpIdentical`、`productDumpIdentical`、`catalogIdentical` 与 `readChecksVerifyEmail` 都通过（验收摘要 `deploy/evidence/local-preview-2026-12-13/ac1-migration-check.json` 的 `checks`）。
- AC#8 ✅（基准）：改动之前取 [ADMIN-US-248](ADMIN-US-248-space-scale-quota-retention.md) AC#1 的运行 [47688812552](https://github.com/aiao-io/aiao/actions/runs/47688812552)（5 万个版本，[结果文件](../../plans/evidence/workbench-scale-50000-run-47688812552.json)）：拉取落后 1 个与 100 个版本的单次调用 p95 为 3.1 与 13.6 毫秒，读取块数 38 与 1134；首次载入 501 页、5.9 秒，首末页相差 13%。改动之后是「Admin scale benchmark」运行 [49072467928](https://github.com/aiao-io/aiao/actions/runs/49072467928)（提交 `44d31746e`，含本故事的读取判定，同样 5 万个版本）：拉取 p95 为 2.3 与 9.2 毫秒（门槛 100），读取块数 39 与 1135；首次载入 501 页、4.7 秒，首末页相差 10%（248 的预算是不超过 20%）；其余门槛项也都通过。`44d31746e` 到 `8458ed322`，读取判定所在的六个旧迁移与 `202612130280` 都没有改动。
- AC#1、AC#2、AC#5 ✅（集成通过；网关一侧的全栈 e2e 在运行 49127494951 的三端项目里通过）：
  - AC#1：集成，同一集成文件的「主干记录、每个 admin\_\* 投影、每个读取函数与私有频道：邮箱未验证的成员与非成员逐项相同」。e2e 是 [`mixed-write-gateway.spec.ts`](../../../apps/fullstack-e2e/e2e/shell/mixed-write-gateway.spec.ts) 的「邮箱未验证、持有 manage 的成员与登录的非成员经网关逐项相同：主干记录、每个 admin\_\* 投影与每个读取函数都得到空或被拒，订阅工作台的私有频道被拒，读邀请记录得到空；管理员、编辑者与只读成员读得到主干记录、订阅成功，管理员读得到邀请记录（ADMIN-US-280 AC#1、AC#2、AC#5 的网关一侧）」（Playwright 项目 react / angular / vue，带 `@local-fixture`，只在一次性栈上跑）：真实账号经 PostgREST 与 Realtime，逐项比对主干记录、每个工作台投影（另加订单与订单项）与写死清单里的 `admin_*` 读取函数的状态码与响应体，两人加入私有频道都得到 `CHANNEL_ERROR`。
  - AC#2：集成，同一集成文件的「管理员、编辑者与只读成员读得到各自有权读的数据，频道判定放行」。e2e 是上面那条网关用例的成员一侧：管理员、编辑者与只读成员读得到主干记录、工作区投影与 `admin_shared_records`，加入频道得到 `SUBSCRIBED`。「与改动前一致」另由三端既有用例在同一轮 PR CI 里的完整一轮承担：运行 49127494951 里 react / angular / vue 三个项目的既有用例全部通过，gate 的三端比对也通过。
  - AC#5：集成，同一集成文件的「邮箱未验证、持有 manage 的成员读邀请记录得到空，与登录的非成员相同；管理员读得到」。e2e 是同一条网关用例的邀请记录一段。
  - 集成里的身份按 PostgREST 的做法注入（`SET LOCAL ROLE` 加令牌声明），频道只求了读取判定；AC 写的经 REST 读与真实订阅由这条网关用例承担，它在运行 49127494951 的 react / angular / vue 三个项目里都通过。
- AC#6 ✅（单元通过；三端用例在运行 49127494951 里通过，gate 的三端比对通过）：
  - 单元 [`session.spec.ts`](../../../../packages/rx-collaboration/src/client/session.spec.ts) 的「冷启动没有确认出本机记下的账号：锁定它在此设备上的工作台副本（契约 C01，ADMIN-US-280 AC#6）」一组：「Auth 拒绝了本机会话（邮箱已改成未验证）：回到未登录，alice 的分支记录全部锁定、未推送的修改留着，「此设备上的数据」里那一行是已锁定；bob 的不动」「本机会话缺失（没有可恢复的会话）、离线冷启动时本机身份已过期：同样锁定；记下的身份照旧在离线时保留，联网后可以重新确认」「确认出的是本机记下的同一个账号（在线确认、离线沿用未过期的身份、连不上 Auth 按离线沿用）：不锁；从没登录过的设备什么都不动」「确认出的是另一个账号（同一浏览器换了号）：锁定本机记下的那个账号，确认出的账号不锁」。
  - 单元 [`controller.spec.ts`](../../../../packages/rx-collaboration/src/client/controller.spec.ts) 的「冷启动时 Auth 拒绝了本机会话（邮箱已改成未验证）：没有身份、不读工作台，此设备上这个账号的分支记录全部锁定，「此设备上的数据」里的副本为已锁定（契约 C01，ADMIN-US-280 AC#6）」「会话失效时锁上的分支记录：同一账号用验证码重新登录之后仍锁着，联网读到工作台的团队页（确认仍有权限）才全部解锁、不只是落脚的那一条，「此设备上的数据」里的副本恢复正常（契约 C01，ADMIN-US-280 AC#6）」「工作台开着时联网重读到团队页：此前锁着、还没联网重新验证的分支记录一起解锁；离线时不重读，锁着的仍锁着（契约 C01）」；锁定戳一半是同一文件的「重读到的团队页比手上的旧、被丢弃：不算确认仍有权限，锁着的分支记录仍锁着（契约 C01 修订第 ⑥ 项）」「重读团队页在途期间另一个标签页锁上了副本（退出工作台、被移出、退出账号）：迟到的读取不解锁，在途时再刷新共用的那一次同样不解锁；之后再发出的读取照常解锁（契约 C01 修订第 ⑥ 项）」「进入工作台时团队页的读取在途期间另一个标签页锁上了副本：读到之后不按它解锁整个工作台，没落脚的分支记录仍锁着（契约 C01 修订第 ⑥ 项）」「进入工作台时团队页的读取在途期间另一个标签页锁上了副本：进入之后定位置停到的那一条同样仍锁着（按读取发出之前的锁定戳确认）；之后再进入照常解锁（契约 C01 修订第 ⑥ 项）」「打开分支之前重读团队页，读取在途期间另一个标签页锁上了副本：迟到的读取不算确认，打开的这条分支记录仍锁着（契约 C01 修订第 ⑥ 项）」。
  - 单元 [`task-ledger.spec.ts`](../../../../packages/rx-collaboration/src/client/task-ledger.spec.ts) 的「解锁一个工作台：联网确认同一账号仍有权限之后，这个账号在这个工作台的全部条目一起解锁，验证时间不动；别的工作台、别的账号仍锁着（契约 C01）」「锁定戳：每次锁定加一（没有条目时也加），按账号分开；同一份存储上的另一个账本读到同一个值（另一个标签页），条目照常列出、不把它当成条目」「解锁带着读取发出之前的锁定戳：读取在途期间又锁过（另一个标签页退出、被移出）时不解锁，戳没变时照常解锁（契约 C01 修订第 ⑥ 项）」「联网确认之后写下一条分支：锁定戳没变时解除锁定、记下验证时间；确认用的读取发出之后又锁过时写成锁定的、验证时间不动，锁定之后才写下的新条目同样锁上（契约 C01 修订第 ⑥ 项）」「锁定戳在存储里损坏（不是非负整数）时按 0 读，下一次锁定从 1 记起」，与 [`team-tasks.spec.ts`](../../../../packages/rx-collaboration/src/client/team-tasks.spec.ts) 的「联网确认早于另一个标签页的锁定（契约 C01 修订第 ⑥ 项，内存团队库）」一组：「定位置带着确认用的团队页读取发出之前的锁定戳：读取在途期间另一个标签页锁上了副本，停到的分支仍锁着、验证时间不动；之后再发出的读取照常解锁」「定位置途中另一个标签页锁上了副本：不给锁定戳时按调用这一刻的，这次定位置不撤回那次锁定」「打开分支（联网验证之后）带着确认用的读取发出之前的锁定戳：期间另一个标签页锁上了副本，打开的分支仍锁着；戳没变时照常解锁」「本页的动作（回到「主干」位置）途中另一个标签页锁上了副本：停到的分支不被这次动作解锁」。
  - e2e 是 [`unverified-email.spec.ts`](../../../apps/fullstack-e2e/e2e/shell/unverified-email.spec.ts) 的「邮箱在登录之后被改成未验证：联网刷新与重开浏览器都回到登录页、不恢复会话、不显示工作台数据，副本锁定；用验证码重新登录即重新验证，回到工作台，副本解锁、未推送的修改仍在，成员行与权限不变（ADMIN-US-280 AC#6）」（Playwright 项目 react / angular / vue，不带 `@local-fixture`，已部署目标上也跑；三端结果由 PR CI 的 gate 按 `framework-parity.mjs` 比对）。「重开浏览器」是关掉持久化的浏览器资料目录、再用同一个目录启动。刷新与重开之后核对登录页、本机没有会话与离线身份、此设备上仍有 1 项未推送的修改、这个账号的本机分支记录全部锁定（登录页上没有账号菜单，读的是「此设备上的数据」那一行所依据的本机分支记录）；验证码登录之后先扣住读工作台清单的那一读，「此设备上的数据」里这一行为 `data-state=locked`、未推送 1 项；放行之后进入工作台，核对 ↑1、记录列表、这一行为 `data-state=normal` 且未推送 1 项、成员行与权限不变。
  - 夹具 `/__email-confirmed` 由 [`e2e-fixtures.mjs`](../../../../packages/rx-collaboration/scripts/e2e-fixtures.mjs) 的 `emailConfirmation(pool)` 经迁移所有者改认证服务的用户表，本机一次性栈与 [`deployed-fixtures.mjs`](../../../../packages/rx-collaboration/scripts/deployed-fixtures.mjs) 都提供；单元 [`e2e-fixtures.spec.ts`](../../../../packages/rx-collaboration/tests/e2e-fixtures.spec.ts) 的「emailConfirmation：经迁移所有者改认证服务的用户表（GoTrue 的管理接口不能撤销确认）」。
- AC#9 ✅（三端用例在运行 49127494951 里通过，gate 的三端比对通过）：e2e 是同一文件的「会话仍有效时两人的邮箱被改成未验证：还没进入过工作台的一人打开实体页地址停在「还不是成员」页；打开过工作台的一人检查更新被服务端按无权拒绝，进入无权访问页，副本锁定、未推送的修改保留、导不出；两人都看不到工作台数据，刷新之后都回到登录页（ADMIN-US-280 AC#9）」（Playwright 项目 react / angular / vue，不带 `@local-fixture`）。还没进入过工作台的一人登录之后读工作台清单的那一读扣到邮箱改成未验证之后，此设备上没有他的副本，断言只认「还不是成员」页、「此设备上的数据」没有行；打开过工作台的一人检查更新之后进入无权访问页，「此设备上的数据」里这一行为 `data-state=locked` 且未推送 1 项，导出修改清单被挡；刷新之后两人都回到登录页。读取被拒之后的锁定走的是失去查看权的既有路径（契约 C12），不经 AC#6 的冷启动锁定。
- AC#11～AC#14 ✅（集成与单元，来自 aiao-media 把协作包装进自己的库之后的实测，AC#12～AC#14 来自设计与实现的三轮独立评审）：
  - 集成 `read-policy.integration.spec.ts` 的「宿主的准入函数在一条语句里最多被问一次，与行数无关：读视图不论是谁、读到几行都恰好一次；读带策略的表，读得到行才问」「装好的视图与策略里没有逐行调用的 can_read() / can_manage()；视图把核对调用者写成与行无关的条件，策略先看这一行的工作台」「视图：核对调用者排在整个执行计划的最前面，联接的哪一侧先扫描都轮不到它前面」「只写了成员资格那一半的视图与策略，核对函数报出它们」（AC#11），「答 false、答 NULL（例如宿主的账号表里没有这一行）与抛错：成员的整个读面与登录的非成员相同，读取函数也不交出数据，个人分区不受影响；抛错的原因写进数据库日志」「准入函数绕回来问到自己：写成「没有被拦下的都放行」也一个都不放行，读取函数与视图都不交出数据；日志写明原因，之后换回正确的写法照常放行」「同一个事务里先抛错、再放行、再问：前一次的结果不留给后一次」（AC#12），「非成员用会报错的筛选试探每个投影与产品表，命中与不命中都只得到空；审计投影由两张表合成，同样如此」（AC#13），「用任何一列筛选，命中这里的行与谁也不命中，问宿主的次数都相同：宿主抛错或很慢，也看不出这里有没有这样的行」「宿主抛错时，命中与不命中都得到空，不报错：被宿主拒绝的成员读带策略的产品表，非成员读平台的引用视图、读嵌入在一起的两个投影（AC#14）」。AC#3 的八类人用例另比对整表写法与 `can_read()`、`can_manage()` 逐项一致，并多一个只有 `manage`、没有 `read` 的成员行。
  - 单元 `read-policy-migrations.spec.ts` 的「视图与行级策略只用整表写法，每条语句判一次；视图用 AND、策略用 CASE 连接两半：直接写 can_read() / can_manage() 会逐行去问宿主（AC#11、AC#14）」。
- 复验（集成用例需要 Docker）：
  - `cd packages/rx-collaboration && pnpm exec vitest run --config vitest.integration.config.mts src/server/read-policy.integration.spec.ts`
  - `cd packages/rx-collaboration && pnpm exec vitest run tests/read-policy-migrations.spec.ts tests/e2e-fixtures.spec.ts src/client/session.spec.ts src/client/controller.spec.ts src/client/task-ledger.spec.ts src/client/team-tasks.spec.ts`
  - `pnpm nx run rx-admin-template-fullstack-e2e:e2e -- shell/unverified-email.spec.ts shell/mixed-write-gateway.spec.ts`
  - 干净栈：手动触发「Admin deploy acceptance」（`.github/workflows/admin-deploy-acceptance.yml`，第 1 步 `migration-check`）
  - 规模基准：手动触发「Admin scale benchmark」（`.github/workflows/admin-benchmark.yml`）

## 技术笔记

- 两种做法，落地时二选一并写回本节。其一，把邮箱验证并进 `can_read()` 等判定函数，每次判定查一次认证服务的用户表，写法与授权函数相同，改动最小。其二，把「邮箱已验证」做成成员行上可以直接读的事实，判定不再跨表，但要处理它与认证服务之间的一致。
- 落地选了第一种。判定集中在一个 plpgsql 函数 `admin_private.caller_verified()`（定义者权限，只回答调用者自己的邮箱是否已验证，授给登录角色，因为 `admin_workspaces` 的视图条件直接调用它），`can_read()` 仍是 SQL 函数，只是多调用它一次；没有认证服务的临时库不在建函数时报错。七处定义收口：`can_read()`、`can_manage()`、`can_read_topic()`、`admin_workspaces` 的三处定义（202611180002、202612070248、202612090264）与审核收件箱 `admin_review_inbox()`（202612080265，范围边界之外多出来的一处，全文检索时找到）。`202612020245` 的邀请预览与拒绝经 `can_read()` 判定或本来就核对邮箱验证，没有改动。读取判定的加固版本因此是每一处的唯一定义，新迁移只做核对，不另起覆盖。
- `can_read()` 现在是 SQL 函数，建函数时就解析函数体。集成用例跑在没有认证服务的临时 PostgreSQL 上，裸镜像的用户表没有邮箱验证列；授权函数为此用了 plpgsql（函数体在调用时才解析，见它的迁移头注）。走第一种做法时 `can_read()` 要同样处理，AC#7 把关。
- 要逐处处置的清单，以实现时对迁移的全文检索为准：`can_read()`、`can_manage()`、`can_read_topic()`、`admin_workspaces` 视图、邀请预览与拒绝的函数。它们有的经 `can_read()` 判定，有的直接读成员行的 `can_read` 列。
- 全量重跑不回退的做法：加固后的定义要成为每一处的唯一定义。函数与视图在旧迁移里被别的对象引用（首个迁移里的策略就引用 `can_read()`），不能只从旧文件里删掉，两种改法都可以：把旧文件里的定义直接改成加固后的版本，或把旧文件里的定义改成「不存在才创建」，由新迁移替换。`admin_workspaces` 在 202611180002、202612070248、202612090264 三个迁移里各定义或改写一次，同样处置。仓库里有先例：热表 `admin_audit` 的读策略从首个迁移移到了 `202612100259_audit_hot_read_policy.sql`，原处留了注释写明原因。不要在 `applyMigrations()` 外面再包一层事务：每个文件里都有自己的 `BEGIN` 与 `COMMIT`，外层事务会被第一个 `COMMIT` 提交掉。AC#7、AC#10 把关。
- 性能：读取判定写在行级策略与视图条件里，可能逐行执行。改动之后按 AC#8 复测；超出预算时把判定收进每条语句只算一次的写法。
- 每条语句只算一次的写法（AC#11、AC#14，2026-12-24 落地）分两半：工作台是 `('team:' || x.team_id || ':app:' || x.app_id) = ANY ((SELECT admin_private.caller_can_read())::text[])`，调用者是 `(SELECT admin_private.caller_verified())`。两个子查询都与行无关，一条语句各算至多一次；调用方按索引的排序与筛选不受影响。邀请记录用 `caller_can_manage()`。
  - `caller_can_read()` 与 `caller_can_manage()` 只看成员资格，不能单独用来放行；只写了这一半的函数、视图与策略由 `unverified_read_paths()` 报出。
  - 问不问宿主不能取决于筛选命中了什么：宿主抛错或很慢时，别人就能逐段猜出邮箱、分支名与评论。第一版把核对放进 `caller_can_read()`，第一轮评审发现调用方的文字比较会先求值，命中别的团队的行时才去问宿主。
  - 视图用 `AND` 连接两半。与行无关的条件在视图里排在整个执行计划的最前面，每次读恰好问一次。不能用 `CASE`：联接的视图里工作台在一张表上，筛选可能在另一张表上，另一侧筛空时整个扫描被跳过。第二轮评审在五万条分支的库上照此猜出了别的团队的分支名；改动之前逐行调用 `can_read()` 的写法同样有这个问题，`admin_invitations` 的邮箱也在内。
  - 行级策略用 `CASE WHEN 工作台 THEN 调用者 ELSE false END`。策略的条件总在逐行的过滤里，用 `AND` 时走索引照样泄露；`CASE` 保证先看工作台，别人的行到不了宿主。
  - 只靠次序关不住。第三轮评审又找到几条路：PostgREST 把产品表与投影嵌在一起读时，先扫描哪一边由规划器按统计信息定；被宿主拒绝的成员读产品表，命中才轮到策略；平台的引用视图 `rx_team_refs` 经 `rx_caller_grants()` 问到宿主，命中才求值。三条都靠「宿主抛错」才看得出来。所以从根上关掉：宿主的函数只经 `admin_private.admitted_by_host()` 调用，抛错按不放行处理。`rx_caller_grants()` 也因此不再跟着报错，宿主自己读它的行级权限不受影响。
  - 没有收回产品表给登录账号的读权限，也没有把宿主的答案记在事务里。前者会改掉现有的读取范围，后者能被直连数据库的会话预先写入；剩下的只有用时差别，规划器跳过一次扫描本来就有这样的差别。
  - PostgreSQL 17.6、五万行、宿主会抛错，九个投影与产品表各取一列，三类人、两种计划模式、四种扫描与联接方式、带不带分页，共 432 组命中与不命中：`CASE` 写法有 16 组不同，现在的写法 0 组。读一页 1000 行两种写法一样快。
  - 没有改用平台的 `rx_caller_scopes('read')`：宿主重放平台 SQL 会把授权函数换回默认，投影会因此读空，直到再装一次。
  - `can_read()`、`can_manage()` 留给只判一个工作区的读取函数，那里每次调用判一次（审核收件箱另在联接里核对一次，共两次）。两种写法的条件必须相同，由 AC#3 的用例比对。
  - 函数名保留 `can_read(`、`can_manage(` 的字样，上一版的核对函数也认得：升级停在任何一个文件之后，或者换回上一版重跑，核对都通过。
- 宿主模式下 `unverified_read_paths()` 只核对协作包自己的对象（[ADMIN-US-291](ADMIN-US-291-collaboration-in-other-repositories.md) AC#28），名单是 `admin_private.own_read_paths()` 与 `own_projections()`：宿主自己直接读 `rx_team` 的函数原先会让安装停在这一步。独占一个库时照旧核对全部。`own_read_paths()` 的正文里不出现上一版核对要找的文字（成员视图的全名分成两段写），装过这一版的库还能装回上一版。宿主的准入函数单独核对，规则与别的函数相反：读成员视图，或用到会回头问它的对象，就停下并给出它自己的说明；直接读 `rx_team.members` 是对的。
  - 哪些对象会回头问，不写名单，由 `admin_private.admission_asks_back()` 照库里现有的定义逐层走：从准入函数提到的函数与视图走起，走得回它自己就算，说明里写出是准入函数里的哪一个名字。`can_read()`、`caller_verified()`、`rx_caller_grants()`、`public.admin_*` 投影、读取函数与平台的 `rx_team_members()` 等都因此报出，经宿主自己的函数或视图转一道也报；宿主换成固定答案的平台函数与宿主自己模式里的同名函数不报。成员视图与 `caller_can_read()`、`caller_can_manage()` 自己不问它，只在准入函数直接提到时报。
  - 大小写、双引号与省掉模式的写法照 PostgreSQL 的规则认；省掉模式的名字按运行时的 `search_path` 找（`"$user"` 是当前账号），函数没有设时沿用调用它的那一个的。注释与字符串在同一遍里去掉，里面提到的名字不算，后面的代码也不会漏看。
  - 绕回自己由运行时关掉，不靠安装时的核对。问宿主只经 `ask_host()`，它执行期间带着一项设置；`admitted_by_host()` 一进来就看到它，便是又问到了自己，以 `assert_failure` 抛出，由最外面那一层接住、按不放行处理。宿主函数里的 `EXCEPTION WHEN OTHERS` 接不住这一种。没有这一步时，会一层层嵌套到栈用完，宿主写成「没有被拦下的都放行」（`NOT …`）时被拦下的成员反而放行了：第 4 批的评审实测到过。
  - 设置由函数自己的 `SET` 带着，不用 `set_config()`：并行查询里不能改设置，函数自己的 `SET` 可以，也会带进并行进程。自己起名的设置要超级用户才建得了这样的函数，所以借用只有 `VACUUM` 才读的 `vacuum_multixact_freeze_table_age`；`VACUUM` 不能在函数里执行，改了它没有别的作用。
  - 试过在调用栈（`PG_CONTEXT`）里找问宿主的那一句，不能用：栈里有调用方写得进去的内容（`pg_graphql` 的字段别名、绑定的参数），他写进那个词，错误就交到他手里，报没报错说出别人的行在不在（AC#14 关掉的那条路）。第 4 批的评审逐个比较取出过别的团队一行里的整个值。现在这项设置只有直接连库的会话自己改得了，那样的会话用 `EXPLAIN ANALYZE` 本来就看得出筛掉了几行。
  - 安装时的核对认不准的都不拦：漏掉的装得上，运行时按不放行处理；误拦会让正确的宿主装不上。查不出来的例如：用 `EXECUTE` 拼出来执行的 SQL、函数体里自己改 `search_path` 之后没写模式的名字、经运算符、聚合函数或参数默认值调用的函数、`U&"…"` 写法的名字、SQL 与 plpgsql 之外的语言写的函数、有几个同名重载的函数（分在 `search_path` 的几个模式里也算）、表上的行级策略。
  - 已知限制（可能放行该拦下的人）：绕回来的宿主把那个错误接住时（`WHEN assert_failure`、`WHEN plpgsql_error`，或在别的语言里接住一切错误），运行时看不见；用到协作包的函数标成 `IMMUTABLE` 时，数据库会记住算过的答案。两种都要安装时的核对也没查出来。README 写明了不要这样写。
  - 已知限制：只看提没提到，不看走不走得到那一句；省掉模式的别名、列名、变量名、标签或 `%ROWTYPE` 与协作包的视图同名、`search_path` 里又有那个模式时会误拦，换个名字或写法即可；`WITH` 里起的名字与它所读的视图相同时会漏掉。
- 审计投影为什么要包一层查询（AC#13）：直接由 `UNION ALL` 组成的视图，PostgreSQL 会把调用方的筛选放进两支、排在读取判定之前，`security_barrier` 不起作用。判定写在外面那一层就没有这个问题。
- 夹具：[`caller-grants.integration.spec.ts`](../../../../packages/rx-collaboration/src/server/caller-grants.integration.spec.ts) 已有八类人，它自己给裸镜像的用户表补了邮箱验证列并登记了每个人，AC#3 在它上面扩展。其余直接调用 `applyMigrations()` 的集成用例（协作包服务端另外 10 个文件、客户端 2 个文件与契约栈夹具）的成员在临时库里没有用户行；读取判定查邮箱验证之后，这些成员会全部读不到数据。补用户行与验证列的步骤收进共用的夹具，各用例不各写一遍。
- 三端用例的账号都由全栈基座的夹具服务在登录之后把邮箱改成未验证得到：真实的验证码登录会把邮箱重新标为已验证，造不出「未验证而刚登录进来」的账号。AC#9 验的是会话尚未重新确认的这一段，AC#6 验的是重新确认之后回到登录页、重新登录即恢复，两条不能互相替代。
- 界面不加新页面：会话层拒绝之后回到登录页是现有行为；仍持有效会话的成员读不到自己的成员行，三端按现有逻辑进入无权访问页或「还不是成员」页。
- AC#6 的副本锁定（已定：冷启动时会话被拒或缺失，「此设备上的数据」里副本也显示为已锁定，按契约 C01 会话矩阵第 1 行「冷启动且会话已过期、缺失或无已验证上下文：保留但锁定团队草稿」实现，改在 `src/client`）：
  - 锁定：会话层 `AuthSession.start()` 在冷启动结束时没有确认出本机记下的那个账号，就锁定这个账号在此设备上的全部分支记录（`TaskLedger.lock`）。四种情形：Auth 拒绝了本机会话（含邮箱已不再验证）、本机会话缺失、离线时本机身份已过期、确认出的是另一个账号。分支记录、团队库与未推送的修改都保留、不展示，「此设备上的数据」里工作台副本与订单库两行显示已锁定；别的账号的记录不动，从没登录过的设备什么都不锁。拒绝之后清本机会话失败时照样锁；启动还没有结果时不动。
  - 解锁：验证码重新登录本身不解锁。联网读到这个工作台的团队页（选中工作台、刷新）才算确认同一账号仍有权限，解锁这个账号在这个工作台的全部分支记录（`TaskLedger.unlock`），不只是随后落脚的那一条；读不到（被拒、离线）时仍锁着。
  - 锁定戳（契约 C01 修订第 ⑥ 项）：每次锁定加一，按账号分开，存在分支条目的键前缀之外，同一浏览器的标签页共用。团队页读取发出时记下锁定戳；解锁、定位置、打开分支与本页的动作写分支记录时都带着这个戳，期间别的标签页锁过（退出工作台、被告知已被移出、退出账号）时不解锁，停到的分支仍锁着、验证时间不动。重读到的团队页比手上的旧、被丢弃时不算确认，先判旧再解锁。锁定戳在存储里损坏时按 0 读。
  - 三端共用协作包的客户端，锁定与解锁不分端实现；三端用例核对的是同一组 `data-state` 与 testid。
- 落地记录：
  - 性能：按 AC#8 复测，拉取与首次载入的实测值都不比改动之前高，读取块数只多 1 个，不需要改成每条语句只算一次的写法。
  - 2026-12-24 改成了每条语句只算一次：那次复测走的是读取函数，投影逐行判定的开销没有量到。临时的 PostgreSQL 17.6 上每个投影一页读 1000 行，用默认的准入函数，新旧两个库交替各读 25 次、取最快一次：改前 62～133 毫秒，改后 7～22 毫秒；宿主的准入函数要查表时，改前会按行数再乘上去。
  - 接受的保留：已部署目标上，邮箱由迁移所有者直接改认证服务的用户表变成未验证（`emailConfirmation(pool)`；GoTrue 的管理接口不能撤销确认）。托管的 Supabase 是否允许 `postgres` 角色这样改还没核实；不允许时 AC#6、AC#9 的两条用例在托管目标上会报夹具错误，届时给它们加 `@local-fixture`。托管目标上第一次跑三端 e2e 是 [ADMIN-US-270](ADMIN-US-270-hosted-supabase-reverification.md) AC#6，在那里见分晓。
  - AC#9「还没进入过工作台」的造法：登录之后外壳要先读到工作台清单才进入工作台，用例用 `page.route` 把这一读扣到两人的邮箱都改成未验证之后才放行，所以此设备上没有他的副本。AC#6 用同一个办法把验证码登录之后的那一读扣住，核对确认仍有权限之前副本仍是已锁定。
  - 网关用例 AC#1 比对的读取函数是写死的 `admin_*` 函数清单（都带 `p_team_id` 与 `p_app_id`），以后新增读取函数要手工加进清单。

## 实现文件

- `packages/rx-collaboration/supabase/migrations/202612130280_read_policy_verified.sql`（登记进 `supabase/migrations.json`）— 只做核对：`admin_private.unverified_read_paths()`，有遗漏时迁移失败
- `packages/rx-collaboration/supabase/migrations/` 的六个旧迁移 — 加固版本直接写在定义处：`202611160001`（`caller_verified()` 与 `can_read()`）、`202611170004`（`can_manage()`、`can_read_topic()`）、`202611180002`、`202612070248`、`202612090264`（`admin_workspaces` 的三处定义）、`202612080265`（`admin_review_inbox()`）
- `rx-admin-template/deploy/scripts/migration-check.mjs` — `readChecksVerifyEmail`
- `packages/rx-collaboration/src/server/read-policy.integration.spec.ts` — AC#1～AC#5、AC#7、AC#10～AC#14 的数据库层
- `packages/rx-collaboration/tests/read-policy-migrations.spec.ts` — AC#7、AC#10、AC#11、AC#14 的静态一半
- `packages/rx-collaboration/src/server/test-database.testing.ts` — 共用夹具：临时库补邮箱验证列，`registerUsers()` 登记已验证的用户行（`caller-grants.integration.spec.ts` 等改用它）
- `packages/rx-collaboration/src/client/session.ts` — 冷启动没有确认出本机记下的账号时锁定它在此设备上的分支记录（AC#6）；单元用例 `session.spec.ts`
- `packages/rx-collaboration/src/client/task-ledger.ts` — `lock()` 加锁定戳，`lockStamp()`、按工作台解锁的 `unlock()` 与带戳写分支记录的 `confirm()`；单元用例 `task-ledger.spec.ts`
- `packages/rx-collaboration/src/client/controller.ts`、`team-tasks.ts` — 联网读到团队页之后按读取发出之前的锁定戳解锁整个工作台；定位置、打开分支与本页的动作带着同一个戳；单元用例 `controller.spec.ts`、`team-tasks.spec.ts`
- `rx-admin-template/apps/fullstack-e2e/e2e/shell/unverified-email.spec.ts` — AC#6、AC#9 的三端用例
- `packages/rx-collaboration/scripts/e2e-fixtures.mjs`（`emailConfirmation(pool)`，夹具路由 `/__email-confirmed`）、`browser-server.mjs` 与 `deployed-fixtures.mjs` — 本机一次性栈与已部署目标都提供这个夹具；单元用例 `tests/e2e-fixtures.spec.ts`
- `rx-admin-template/apps/fullstack-e2e/e2e/shell/mixed-write-gateway.spec.ts` — AC#1、AC#2、AC#5 的网关一侧（真实账号经 PostgREST 与 Realtime）
- `rx-admin-template/requirements/ac-continuity.md` — ADMIN-US-203、ADMIN-US-219 相应行的说明（已随 `88ee5d542` 更新）

## References

- [D-36 按实体定写入模式](../../decisions.md#d-36按实体定写入模式直写实体走日志同步公开商品对访客可读)
- [共享契约 C14](../../collaboration-contract.md#c14写入模式直写实体与公开投影)
- [混合写入验证记录](../../plans/mixed-write-verification.md)
- [ADMIN-US-224 团队库接入标准 Supabase 适配器](ADMIN-US-224-team-database-standard-grants.md)
- [ADMIN-EPIC-004](../../epics/ADMIN-EPIC-004.md)
