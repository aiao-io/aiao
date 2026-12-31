---
id: epic-015-identity-scoped-sync
status: In Progress
startDate: 2026-11-19
targetDate: TBD
owner: jimmy
---

# 按身份授权的同步与本机数据隔离

## 愿景

同一后端的两个用户只能读写各自获准的数据。换账号、断线重连、授权扩大或收回之后，本机可见的数据最终等于服务端以该身份重新查询的结果；旧账号的草稿、待发请求和迟到响应不会进入新账号。能力落在 `packages/*`，Admin 是第一个三端业务验收，不是唯一入口。

## 为什么单列一个 Epic

[US-225](../stories/adapter/US-225-supabase-sync-protocol-access-baseline.md) 收口 anon 与分支写入之后，Supabase 日志同步已经支持按 `rx_caller_buckets()` 隔离带 bucket 的日志与实时通知，但未分区旧日志仍对全部 authenticated 可读。`SyncType.Filter` 的过滤条件由客户端传、不构成授权，账号切换后的本机数据清理、按行不可见即不存在、完整三端身份绑定仍需按身份授权方案继续推进，不属于 epic-004 的单点加固，也不属于 epic-006 / epic-014 的提交图能力。

## 立项

owner 明确了目标：不同用户同步到自己有权限的数据是关键，没登录的用户能看到全部公开数据。据此立项，先做每个身份一个本地库（[US-035](../stories/core/US-035-identity-bound-local-database.md)）、只读同步（[US-033](../stories/core/US-033-identity-scoped-read-sync.md)）与规则之外公开数据的在线浏览（[US-036](../stories/core/US-036-browse-public-data-outside-sync-rule.md)），写入与实时刷新放在后续故事。

## 已拍板的方向

以下是当前生效的结论，按主题排列。

### 授权模型

- **读授权按分区裁决。** 数据按授权边界分区（公开区、每个租户或团队一个区，需要时每人一个区）。区由服务端算（业务表的生成列），谁能读哪些区由 RLS 裁决。owner 确认权限是租户、团队、项目这类分区式的，且登录用户需要离线可用、可写的完整同步。
- **授权与筛选分开。** 实体同步规则（`remote.filter()`）只在能读的区里挑行，客户端改规则扩大不了授权。
- **正文由业务表裁决。** 分区日志只记哪个区的哪一行变了，不存行内容；正文在拉取时按调用者身份从业务表读，业务表的 RLS 与列权限照常生效。依据见 [US-033 的试验记录](../stories/core/US-033-bucket-log-spike.md)。
- **权限沿用成员现有的六项权限。** 六项是 admin-template 协作模型的 `read / edit / comment / review / merge / manage`（`git show origin/admin-template:rx-admin-template/packages/collaboration/src/model.ts`）。行级策略直接读成员权限：read 对应 SELECT，edit 对应增删改。不引入 GitHub 式 read / write / maintain / admin 四级角色。
- **租户内分管理员与员工。** 管理员 = `read + edit + manage`，员工 = `read`，是权限集合的两个预设，不是固定角色。权限存在成员表，不放 JWT；写策略、远端变更历史的可见性与 `rx_caller_grants()` 出自同一个成员权限函数。员工看不到远端变更历史；员工能看到成本价，因为列权限按数据库角色授予，分不出员工与管理员（[US-234](../stories/adapter/US-234-supabase-tenant-member-permissions.md)）。
- **本地按作用域判定只是快速失败。** 实体声明行的作用域与增删改所需的权限，越权在本地公开写入口当场拒绝，三端界面按行显隐；安全边界仍只在 RLS（[US-029](../stories/core/US-029-rbac-owner-role-permission.md)）。
- **公开数据给 anon，不靠匿名账号。** 公开区对 anon 可读，未登录用户直接以 anon 身份同步；匿名登录只留给演示推送一类场景。

### 同步协议

- **分区日志与旧日志同表、按区隔离。** 分区实体的变更照样记进 `rx_change`，带上 `bucket` 列；读取与实时频道按 `rx_caller_buckets()` 放行，未分区的旧日志保持 [US-225](../stories/adapter/US-225-supabase-sync-protocol-access-baseline.md) 的授权。试验时定的是单独成表，实现改成了加列，以 [US-033](../stories/core/US-033-identity-scoped-read-sync.md) 与参考 SQL 为准。
- **日志由服务端按落库的行写。** 源变更里只取编号、事务号、编辑时间与这次要改的列；日志、历史与逐实体回执都看真正变了的行，没有改到行就没有日志（[US-250](../stories/adapter/US-250-server-written-change-log.md)）。
- **变更历史与同步日志分开。** 同步日志（含分区日志）不带正文的规则不变；完整前后快照、操作者与来源只进独立的历史表，覆盖所有登记同步的表，只对当前能编辑该行的成员经受控 RPC 按列权限开放（[US-229](../stories/adapter/US-229-supabase-change-history.md)）。
- **一行换区时旧区只记移除。** 换租户、公开改私有时，旧区的成员只收到「移除」，新区收到一条写入。
- **公开数据也走分区同步，按实体同步规则只取一部分。** 登录用户与 anon 都能订阅公开区，但只同步实体规则选中的行（例如关注的分类、近期的、收藏的），这部分离线可用；不做公开数据的全量下载。
- **进度与规则绑定，规则变化要补齐与清理。** 拉取进度按区 × 实体分开，并记下当时的规则。加入区或放宽规则时先拉快照再增量；退出区、收窄规则或行离开规则时自动清理本地，跳过未推送的行。滚动时间窗口这类只收窄的变化不重拉快照。
- **直读对账只留给在线浏览。** 以身份直读业务表再对账（QueryCache）只覆盖查过的范围，加入、退出租户要全量对账，Supabase 下不能写远端，因此只保留给「不落地、只在线浏览」。
- **实时刷新放到后续故事。** 第一批故事靠同步时拉取。

### 本机隔离

- **每个身份一个本地库。** 库与身份绑定，对不上就停下报错、不混数据，不自动改绑；应用按身份打开各自的库。拉取进度随库隔离，不需要再按身份分键。
- **会话与换号归平台。** 2026-11-28 owner 定方向：应用连 Supabase 要有一套标准逻辑。登录、会话恢复、离线身份、跨标签页与按身份换库由平台会话层提供（[US-237](../stories/adapter/US-237-supabase-session-layer.md)），应用不再各写一套；Admin 是它的第一个三端业务验收。

### 范围边界

- **不做分支远程删除保护。** 平台和产品都没有远程删除分支的功能，有了再谈。
- **Admin 按实体定写入模式，协作链路由 Admin 自己演进。** Admin 的 [D-14](../../rx-admin-template/requirements/decisions.md#d-14单一数据通道) 定了单一数据通道，[D-36](../../rx-admin-template/requirements/decisions.md#d-36按实体定写入模式直写实体走日志同步公开商品对访客可读) 把它修订为按实体定：仅经 PR 的实体只走提交交换 + 服务端权威合并，保持 `SyncType.None`，只经合并改变（Admin 协作契约 C06）；直写实体（用户端的购物车）走本 Epic 的日志同步与 RLS 直写；服务端优先的实体（订单与订单项，[Admin D-37](../../rx-admin-template/requirements/decisions.md#d-37本地优先订单服务端优先本机可离线)）只经服务端命令写入，经本 Epic 的分区同步只读下行；同一个实体只走一条通道。合并事务把主干上公开的记录写进一张只读的公开投影，再经分区同步下行：它是主干的只读下游，不是第二条写通道。D-36 与 D-37 随 Admin 的 ADMIN-US-281～287 交付生效，交付之前 Admin 不部署日志同步。协作私有包按 Admin 的同步工作台重做蓝图演进，不等平台。Admin 连接层（会话、身份、授权快照）走本 Epic 的平台能力；把提交交换与仅经 PR 的链路做成可复用能力登记在 [epic-017](epic-017-pr-only-team-data.md)，不在本 Epic。

## 目标

勾选的条目已由所列故事交付。未勾选的条目还剩什么、归谁，见[未认领的缺口](#未认领的缺口)；没有故事认领的部分不计入任何统计，也不按 Epic 惯性排期。

- [x] 读隔离：两用户、两租户各自只同步到获准的分区；首次同步、成员关系变化而业务行未写、行换区、规则放宽与收窄之后，本机集合等于服务端按该身份查询的结果（[US-033](../stories/core/US-033-identity-scoped-read-sync.md)）
- [x] 直写：分区实体的本地增删改、撤销与重做、离线待推与重连推送；失去权限后的待推变更被服务端拒绝、本机对齐（[US-034](../stories/core/US-034-bucketed-entity-local-writes.md)）
- [x] 失权移除：退出分区或收窄规则后，下一轮同步整块清掉本机该区的行，有待推变更的行与仍被本地引用的行保留（[US-033](../stories/core/US-033-identity-scoped-read-sync.md)）
- [x] 本机数据按账号隔离：库名用不含 PII 的不透明键，打开时与同步前核对身份，换身份时丢弃在途响应（[US-035](../stories/core/US-035-identity-bound-local-database.md)）；多标签页广播身份变化、按会话代次丢弃迟到回调（[US-237](../stories/adapter/US-237-supabase-session-layer.md)）；按身份移除本机全部库（[US-042](../stories/core/US-042-remove-account-data-from-device.md)，读占用与不建库判断存在见 [US-242](../stories/adapter/US-242-per-database-storage-usage.md)、[US-243](../stories/adapter/US-243-local-database-exists-without-creating.md)）；别的身份的备份恢复不进来（[US-040](../stories/core/US-040-restore-identity-binding.md)）
- [x] 区内列权限：同一个区里成员可读的列不同时，正文按当前身份从业务表读（[US-033](../stories/core/US-033-identity-scoped-read-sync.md)）
- [x] 规则之外的公开数据：另声明一个只读浏览实体在线浏览，不进同步子集（[US-036](../stories/core/US-036-browse-public-data-outside-sync-rule.md)）
- [x] 写入模式：直写（[US-034](../stories/core/US-034-bucketed-entity-local-writes.md)）；按成员权限只读（服务端 [US-234](../stories/adapter/US-234-supabase-tenant-member-permissions.md)，本地判定与界面 [US-029](../stories/core/US-029-rbac-owner-role-permission.md)，整库一个作用域 [US-039](../stories/core/US-039-instance-access-scope.md)）；仅经 PR 由 [epic-017](epic-017-pr-only-team-data.md) 交付
- [x] 远端变更历史：每次业务写入在独立于同步日志的历史表里记完整前后快照、操作者与来源，只对当前能编辑该行的成员经受控 RPC 按列权限开放（[US-229](../stories/adapter/US-229-supabase-change-history.md)）
- [x] 租户内成员权限：管理员能改、员工只能看；越权的写在服务端被拒、在本机对齐，本地写入口当场拒绝，三端按行显隐（服务端与演示 [US-234](../stories/adapter/US-234-supabase-tenant-member-permissions.md)，本地判定与三端界面 [US-029](../stories/core/US-029-rbac-owner-role-permission.md)）
- [x] 三端验收：实体列表与详情的权限矩阵（[US-029](../stories/core/US-029-rbac-owner-role-permission.md) 阶段 D）；身份切换的平台能力（[US-237](../stories/adapter/US-237-supabase-session-layer.md)），三端业务验收由 Admin 的 ADMIN-US-222～224 承接。同步流程的三端验收同样由 Admin 承接：三端应用各自的 `rx/order-database.ts` 都装 `aiaoRxPluginSync`，由 Admin 的三端全栈 e2e 覆盖；平台自己没有三端的同步流程用例
- [x] 只接身份与授权：自带数据协议、不走日志同步的库也能用平台的身份核对与授权快照，服务端只需授权函数（[US-238](../stories/adapter/US-238-supabase-adapter-identity-grants-only.md)）
- [ ] 日志取自落库的行：变更日志与历史由服务端按真正落库的行写，别的设备收到的就是数据库里的样子；已有的库一条命令升好（[US-250](../stories/adapter/US-250-server-written-change-log.md)）
- [ ] 区内按行细分：同一个区里成员可读的行不同时，分区日志不向成员暴露他读不到的行的 id 与变更时间（尚无故事认领）
- [ ] 存在性信号：推送对调用方不可见的行按「不存在」回执，不再区分「被拒绝」与「已不存在」（尚无故事认领）

## 未认领的缺口

对照实现核对的结论。前两条对应上面未勾选的目标，是读授权边界上的信息泄露；后三条是立项时设想、实现没有照做的部分，现有做法暂时够用。owner 已定（2026-12-21）：五条都先记录在这里，留待以后解决，现在不立故事、不排期；写明的条件出现时优先立故事。

| 缺口                       | 今天的行为（证据）                                                                                                                                                                                      | 谁会踩到                                                                                     | 去向                                                                                                                                              |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| 区内按行细分               | 分区日志按 `rx_caller_buckets()` 整区放行，不经业务表的行级策略：区里每个成员都拿得到该区每一行的 id 与变更时间，正文才按身份从业务表读                                                                 | 在同一个分区里再用 RLS 按行限制可读的应用。仓库里没有这样的用法：演示与 Admin 都是区即读边界 | 立项前先定口径：要么在文档写明「分区就是读边界，区内不要再按行限制可读」，要么立故事让日志读取叠加行级策略                                        |
| 存在性信号                 | 推送回执用 `denied` 与 `gone` 区分「被行级权限拒绝」与「行已不存在」；判据 `rx_existing_ids` 是 `SECURITY DEFINER`、关掉行级安全、对 `authenticated` 开放，任何登录用户都能探测同步表里某个 id 是否存在 | id 可猜或会外泄的部署。uuid 主键下要先拿到 id 才能探测                                       | 它取代 [US-218](../stories/adapter/US-218-supabase-rls-push-integrity.md) AC#2 的区分，是对已发布回执的行为变更，立故事时连同旧客户端的兼容一起定 |
| 读取隔离由实体声明         | 实体是否分区由远端登记决定（`rx_entity_sync_info` 的 `bucketed`），客户端元数据没有对应声明；客户端以为分区、远端没登记时，这个实体按未分区日志同步，不报错                                             | 部署漏了分区列的运维。漏了之后读到的是该表全部可读日志，范围由未分区日志的授权决定           | 留待以后解决。出现一次漏配导致的越权读取，或有应用要求连接期校验时优先立故事                                                                      |
| 失权移除按授权代次原子替换 | 没有授权代次：每轮同步取一次能读的区、与本地比较后清理（`removeBucketScope`），清理与拉取不是一次原子替换；失权到下一轮同步之间，本机仍留着旧分区的行                                                   | 要求撤权立即在本机生效的应用。团队协作一侧的撤权即时生效已由 epic-017 的实时频道交付         | 留待以后解决。日志同步的实体出现这个要求时优先立故事，授权代次的来源届时一并决定                                                                  |
| 一个实体既同步又在线浏览   | 同一个实体的同步类型互斥；规则之外的行由另声明的只读浏览实体承担（[US-036](../stories/core/US-036-browse-public-data-outside-sync-rule.md)）                                                            | 没有：两个实体的做法已覆盖「没登录的用户能看到全部公开数据」                                 | 留待以后解决。出现第一个要求同一实体既同步又在线浏览的应用时再立故事                                                                              |

## 故事

> 本清单只列范围，**不带状态**。状态见 [status-overview](../status-overview.md)（真相源是各 story 的 YAML `status`）。

- [US-033 按授权分区同步（只读）：分区决定能读什么，实体同步规则决定同步哪些](../stories/core/US-033-identity-scoped-read-sync.md) (High)
- [US-035 每个身份一个本地库：打开时核对身份，换账号不混数据](../stories/core/US-035-identity-bound-local-database.md) (High)
- [US-036 规则之外的公开数据：在线浏览走只读浏览实体，不进同步子集](../stories/core/US-036-browse-public-data-outside-sync-rule.md) (High)
- [US-034 分区实体的本地写入：本地增删改可撤销/重做，推送后锁定](../stories/core/US-034-bucketed-entity-local-writes.md) (High)
- [US-229 Supabase 远端变更历史：每次业务写入记完整前后快照，只对能编辑的成员开放](../stories/adapter/US-229-supabase-change-history.md) (High)
- [US-234 Supabase 租户内成员权限：管理员能改、员工只能看，dev-rx-supabase 完整演示](../stories/adapter/US-234-supabase-tenant-member-permissions.md) (High) — A 服务端成员权限与演示（演示部分排在 epic-016 的页面骨架之后）→ B 演示接入引擎声明（前置 US-029 阶段 C）
- [US-029 按作用域的成员写权限：实体声明作用域与所需权限，本地写入口快速拒绝，三端按行显隐入口](../stories/core/US-029-rbac-owner-role-permission.md) (High) — A 声明与校验 → B 授权快照与本地判定 → C Supabase 授权来源（前置 US-234 阶段 A）∥ D 三端按行派生
- [US-237 Supabase 会话层：一个客户端负责登录、会话恢复、离线身份与按身份换库，应用不再各写一套](../stories/adapter/US-237-supabase-session-layer.md) (High)
- [US-039 整库一个作用域：库里每一行都属于同一个团队时，实体不带作用域列也能按授权快照判定写入、三端按权限显隐](../stories/core/US-039-instance-access-scope.md) (Medium)
- [US-238 Supabase 适配器只接身份与授权：不走日志同步的库不订阅变更频道、不探日志表，服务端只需授权函数](../stories/adapter/US-238-supabase-adapter-identity-grants-only.md) (Medium)
- [US-040 恢复归档时核对身份绑定：别的身份的备份恢复不进当前身份的库，没有绑定的旧备份照常恢复](../stories/core/US-040-restore-identity-binding.md) (High)
- [US-041 授权快照的取得时间不借用 updatedAt：刷新改写那一行之后读回的仍是取得时间，交错的刷新按开始的先后定胜负](../stories/core/US-041-grant-snapshot-taken-time.md) (High) — 改写走同一事务里的删后新建
- [US-240 换号不整页刷新：三端绑定支持把注入的 AiaoRX 实例换成另一个身份的库](../stories/framework/US-240-swap-rx-instance-on-identity-change.md) (Low) — 立项池
- [US-042 从此设备移除此账户数据：dropStorage 登记为受支持的移除入口，按身份移除本机的全部库](../stories/core/US-042-remove-account-data-from-device.md) (High) — 按待冻结决策 2 已冻结的三项实现
- [US-242 按库读取本机存储占用：「此设备上的数据」能列出每个库各占多少](../stories/adapter/US-242-per-database-storage-usage.md) (High) — 随 US-042
- [US-243 不建库判断本机库是否存在、有无内容](../stories/adapter/US-243-local-database-exists-without-creating.md) (High) — 随 US-042
- [US-043 按实体限定拉取的分区：购物车、个人订单只拉本人分区，公开商品只拉公开分区](../stories/core/US-043-entity-scoped-bucket-pull.md) (Low) — 立项池；购物车这条路径上的空查已由单分区批读消掉，剩下不走批读的多分区拉取
- [US-244 合并 Supabase 日志同步重复的元数据往返：先在客户端去掉多余的问询，再让拉取与写入带回远端标识](../stories/adapter/US-244-supabase-sync-metadata-round-trips.md) (Low) — 立项池，剩下不走批读的多分区拉取；A 客户端去冗余 → B 不经批读的分区拉取带回远端标识（候选，写入一侧由 US-245 承接）
- [US-044 推送请求带回对账读取：写入与推后那次读取在同一个事务里，推后拉取不再单独请求，撤权清理照样清干净](../stories/core/US-044-skip-reconcile-pull-after-push.md) (Medium) — Storefront 计划 P6
- [US-245 Supabase 日志同步的远端身份核对并进请求：批读与写入在请求里核对，入口与回执落库前不再单独问 rx_backend_id](../stories/adapter/US-245-supabase-backend-check-in-request.md) (Medium) — 承接 US-244 阶段 B 的写入一侧
- [US-246 订阅之后的待拉校验由订阅之后的整库批读结清：批读等实时订阅有了结局再发，覆盖了就不再统计](../stories/adapter/US-246-subscription-check-settled-by-exchange.md) (Medium) — Storefront 计划 §3.3
- [US-247 条件写入代替推前读取：远端在本机游标之后有别的客户端的改动时一行不写、交回那一段，本机裁决之后再推](../stories/adapter/US-247-conditional-push-replaces-pre-pull.md) (Medium) — Storefront 计划 P7
- [US-248 公开目录按版本共享快照：访客先看版本清单，本机已是最新就不发请求，第一次打开取能被 CDN 缓存的快照](../stories/adapter/US-248-public-snapshot-by-version.md) (Medium) — Storefront 计划 P8
- [US-250 推送日志由服务端按真正落库的行产生](../stories/adapter/US-250-server-written-change-log.md) (High) — A 服务端脚本 → B 升级、退回与文档 → C Admin → D 客户端（不随 0.1.0，放在之后的版本）

US-043 / US-244 / US-044 是 Supabase 日志同步的请求优化，改公共包与平台 SQL，所以登记在平台、不挂 Admin（Admin 的 ADMIN-EPIC-011 不改公共包）。三条共用一个基线：Admin 购物车集成用例里 ADMIN-US-288 AC#8 的请求预算。立项时只改了购物车的一轮普通用户 16 次、有一个可读工作台的成员 18 次；US-245 之后两类账号都是 3 次，US-044 与 US-247 之后是 1 次。

前置的访问底线 [US-225](../stories/adapter/US-225-supabase-sync-protocol-access-baseline.md) 归 epic-004。

## 演示

`dev-rx-supabase` 的 `/catalog`（商品目录）在同一个后端上走通第一批三个故事，说明见 [demo README](../../apps/dev-rx-supabase/README.md#商品目录按身份授权的同步)：

- 访客（anon，不登录）只同步公开区里规则选中的分类，成本价没有列权限；Alice（星河零售）、Bob（极光百货）各自还同步所在租户的内部商品（US-033 AC#1、#2）。
- 「模拟服务端变更」以当前身份直写业务表：公开改内部、删除、加入或退出租户之后同步，本机按区补快照或整块清理（US-033 AC#3～#7）。
- 每个身份一个本地库，切换身份就是打开另一个库；别的标签页换了身份，本页同步被身份守卫拦下（US-035）。
- 规则之外的公开商品在线浏览，一键把分类加进同步规则（US-036）。
- 所在租户的商品在本机新建、编辑、删除，推送之前撤销、重做，推送之后锁定；访客的写入口禁用（US-034）。
- 所在租户的商品打开「历史」看远端记下的每次修改：前后值、操作者与写入路径；访客与别的租户的成员没有入口（US-229）。
- 远端 e2e：[catalog-sync.spec.ts](../../apps/dev-rx-supabase-e2e/src/catalog-sync.spec.ts)、[catalog-local-writes.spec.ts](../../apps/dev-rx-supabase-e2e/src/catalog-local-writes.spec.ts)。

## 现状核实（`258856694`）

| 论断                             | 证据                                                                                                                                                                      |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 日志拉取不经业务表 RLS           | [`rx_pull_changes`](../../docker/sql/02-rx-sync-functions.sql) 读的是 `rx_change` 本身，业务表的策略管不到日志里的 `beforeData` / `afterData`                             |
| filter 只缩小范围，不是授权      | 同一函数的 `p_filter` 由客户端传、可以不传；`OR NOT change."snapshotComplete"` 让快照不完整的日志直接放行                                                                 |
| 失去读权限的行留在本机           | 增量拉取只写入新变更，没有「此行对你已不可见」的移除信号                                                                                                                  |
| 游标不分身份                     | [`sync-record-utils.ts`](../../packages/rx/src/sync-contract/sync-record-utils.ts) 的 ``const syncId = `${namespace}:${entity}:${branchId}`;``                            |
| QueryCache 的对账天然受 RLS 约束 | [`QueryCacheEngine`](../../packages/rx-plugin-querycache/src/QueryCacheEngine.ts) 以调用方身份查远端元数据，`planReconcile` 把 `orphanIds` 列入删除，出站队列占着的行跳过 |
| `context.userId` 不是凭据        | 由调用方设置，只用于写审计；实体的 `'both' / 'system'` 写权限不判成员、所有者或行读取（[US-027](../stories/core/US-027-entity-permission-model.md)）                      |

## 验收矩阵（立项时细化）

- 同一 authenticated 角色下两个用户、两个租户：首次同步、成员关系变化而业务行不变、换号、断线重连、分页期间权限变化之后，本机集合等于以该身份重新执行授权查询的结果。
- 篡改租户键、主键、提交作者或分支 ID 都被拒绝；被拒的写入不产生部分业务更改，也不产生审计副作用。
- 业务表没有 SELECT 授权、RLS 无匹配策略、列权限不足分别得到正确的拒绝；不把「查询返回 0 行」一律当成权限错误。
- 账户 A 切换到 B 后，数据库、查询缓存、working-tree、游标、待推队列与迟到响应完全隔离；A 重新登录并经服务端授权后才恢复 A 的数据。
- 同一主体刷新令牌且授权未变时不重建。

## 待冻结的决策

1. 首批纳入的实体，以及每个实体的 `sync.type` 与写入模式：由接入的产品按实体决定，平台不预设所有表都适合双向同步或整行缓存。Admin 的取舍见范围边界「Admin 按实体定写入模式」。
2. 锁定后的本机数据：平台不自动清理，一直保留到用户手动移除；没有待发送内容也不自动清理；共享设备退出即清理不作平台默认，由应用决定是否调用按身份移除（owner 2026-12-18 定，由 [US-042](../stories/core/US-042-remove-account-data-from-device.md) 实现）。**备份导出规则仍待定**：没有故事承接，定之前导出的归档按 [US-040](../stories/core/US-040-restore-identity-binding.md) 带身份绑定、恢复时核对。
3. 重新对账的代价上限：加入一个区或实体规则被改写时，要按「区 × 实体」重拉快照并对账；数据量到多少时改为分批或后台进行还没有定。[US-033](../stories/core/US-033-identity-scoped-read-sync.md) 已按现有做法关闭，这一项不再阻塞它；起点数据见 [US-033 的试验记录](../stories/core/US-033-bucket-log-spike.md)的量级表，第一个踩到首次同步耗时的产品实体出现时再定。
4. 授权代次从哪里来（成员关系表的版本号、令牌声明，还是服务端接口）：已交付的故事都用不到它，每轮同步取一次能读的区、与本地比较即可。只在[未认领的缺口](#未认领的缺口)里「失权移除按授权代次原子替换」立项时才需要决定。

## 非目标

- 分支远程删除保护。
- GitHub 式 read / write / maintain / admin 四级角色。
- 对同一个实体同时走日志同步与提交交换（双通道）。不同的实体可以各走一条：Admin 按实体定写入模式（Admin D-14、D-36），同一个实体不并用。Admin 协作链路怎么演进由 Admin 自己的需求管理，不在本 Epic 范围内，见范围边界「Admin 按实体定写入模式」。
- 由实体配置自动生成 RLS 策略；任意 SQL RLS 也不能反推成前端 ACL。
- CRDT 与自动合并：同步冲突按 git 方式由用户裁决（见 [livestore-research](../livestore-research.md) 结论表）。
- 在浏览器使用 `service_role` 或其他绕过 RLS 的凭据。

## References

- 原始设计稿 `redesign.md` 由本 Epic 取代，已随 admin-template 分支的 `3855b58e` 删除；原文可用 `git show dded3edc:redesign.md` 取回。
- [US-218 RLS 下的推送完整性](../stories/adapter/US-218-supabase-rls-push-integrity.md)、[US-225 Supabase 日志同步的访问底线](../stories/adapter/US-225-supabase-sync-protocol-access-baseline.md)
- [US-033 的试验记录：分区日志带不带正文、是否单独成表](../stories/core/US-033-bucket-log-spike.md)
