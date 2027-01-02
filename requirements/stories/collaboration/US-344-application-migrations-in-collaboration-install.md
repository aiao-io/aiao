---
id: US-344
title: 协作包的安装支持应用自己的迁移，不再认识商城
status: Done
priority: High
epic: epic-019-collaboration-package-delivery
created: 2026-12-31
updated: 2027-01-02
tags: [collaboration, install, sql, migration]
---

# 用户故事：协作包的安装支持应用自己的迁移，不再认识商城

## 作为/我想要/以便

**作为** 用协作包搭工作台、又有自己业务表的应用开发者
**我想要** 把自己的迁移和安装基线交给协作包的安装程序，一次装好、一起核对
**以便** 业务的表、函数与触发器留在应用的仓库里，协作包不用为某一个应用改代码

## 背景

协作包里带着一套示例业务「商城」（商品目录、订单、购物车）：6 份迁移、目录接口、安装核对与测试夹具都认识它。独占一个库的安装方式总是把它一起装上，也没有办法让应用带自己的迁移。Admin 模板要搬到自己的仓库，商城归模板，协作包得先学会装「别人的」业务。

## 范围边界

### In Scope

- 安装、安装核对与命令行都接受一个应用目录：迁移加上应用自己那部分安装基线
- 应用的迁移排在协作包全部迁移之后执行；应用可以替换 `rx_caller_buckets()` 与 `rx_caller_can_edit()`，平台升级时由安装程序带回
- 库里有协作包和应用都不认识的同步登记时，在动库之前停下
- 应用的迁移受读取权限核对约束
- 命令引擎、提示文字与安装核对去掉商城的专用分支
- 商城在协作包内部先分到单独的目录，每个调用方显式传入；旧库升级前后内容不变的证明

### Out of Scope

- 宿主模式：装进已有业务的库的应用自己跑自己的迁移，行为不变
- 把商城的文件搬进模板，以及目录接口：归模板的 [ADMIN-US-293](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-293-shop-server-in-template.md)
- 一个库里装多个应用目录：没有使用方，需要时另立故事
- 认出一张同步表都没登记过的应用：漏给目录时安装照样做完，两个平台函数回到平台默认，README「[带上应用自己的迁移](../../../packages/rx-collaboration/README.md#带上应用自己的迁移)」写明了这一点。AC#4 原来没有写这个范围，产品负责人 2026-12-31 定：只管登记过同步表的应用

## 验收标准

| #   | 前置条件                                            | 操作                               | 预期结果                                                                                                       | 状态 |
| --- | --------------------------------------------------- | ---------------------------------- | -------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 空库，一个带迁移与基线的应用目录                    | 安装，再核对                       | 应用的迁移在协作包之后执行；核对通过；协作包自带的示例应用走的是同一条路                                       | ✅   |
| 2   | 应用替换了两个平台函数的库                          | 用新版协作包升级                   | 平台事务提交的那一刻，两个函数的定义与执行权限就是应用的版本，没有一段时间是平台默认                           | ✅   |
| 3   | 应用基线改写了协作包的条目，或带了角色、成员守卫    | 安装                               | 一条 SQL 都不执行就停下，写明是哪一条                                                                          | ✅   |
| 4   | 装过应用的库，应用登记过同步表                      | 不给应用目录，再安装一次           | 在执行任何平台脚本之前停下，库里没有任何变化                                                                   | ✅   |
| 5   | 宿主自己登记过实体的库                              | 以宿主模式安装；另一次传入应用目录 | 前者照常装完；后者连库之前就拒绝                                                                               | ✅   |
| 6   | 应用迁移里有一个读成员数据却不核对邮箱验证的函数    | 安装                               | 失败并点名，库里没有留下这个函数；修好之后再装能通过                                                           | ✅   |
| 7   | 商品的价格越界、标识被占用、标识格式不对            | 合并                               | 三种拒绝的提示文字与原因和以前一样；两个工作台同时抢一个标识，仍是一成一败；引擎的代码里没有商城的错误码与表名 | ✅   |
| 8   | 拆分前最后一版、`v0.0.31`、`v0.0.33` 装的带商城的库 | 升级，再连装两遍                   | 业务数据、回执、登记与时间逐行不变，只有用例写明的函数有差异                                                   | ✅   |
| 9   | 旧版装的库，不含商城，带着示例应用                  | 升级                               | 通过；这份用例留在协作包，保护平台 SQL                                                                         | ✅   |
| 10  | 打包                                                | 看 tgz                             | 没有商城的迁移；aiao-media 引用的 `exampleMigrations` 还在，是空清单                                           | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据（文件都在 `packages/rx-collaboration/src/server/`，另外写明的除外。商城的用例后来随它搬到管理台模板的 `rx-admin-template/packages/shop-server/src/server/`，下面带「商城服务」的都在那里，把命令里的项目换成 `rx-admin-template-shop-server`。`*.integration.spec.ts` 用 `pnpm nx run rx-collaboration:test-integration` 复验，要 Docker 与本地的发布标签，CI 的 integration job 跑它；其余用 `pnpm nx test rx-collaboration` 复验，CI 的 test job 跑它）：

- AC#1：`install-application.integration.spec.ts`「空库：先装协作包，再按文件名执行应用的迁移；核对通过，命令行也一样」。装的就是协作包自带的示例应用 `packages/rx-collaboration/tests/fixtures/sample-application`。
- AC#2：同一文件「平台事务提交的那一刻，两个函数的定义与执行权就是应用的，授权函数是协作包的；整个升级里从没有出现过别的版本」。旧版装的库见 AC#8、AC#9。
- AC#3：`install.spec.ts`「应用基线…：安装、只重跑产品迁移与核对都一条 SQL 都不执行，写明是哪一条」，改写表、改写函数、换掉授权函数、带角色、带成员守卫各一条；真库上见 `install-application.integration.spec.ts`「应用基线改写协作包的条目、带了角色或成员守卫（AC#3）」那一条。
- AC#4：`install.spec.ts`「库里登记过协作包与应用都不认识的实体（…）：没有执行任何语句就停下」与 `install-application.integration.spec.ts`「装过应用的库不给应用目录（AC#4）」那一条；商城见商城服务的 `shop-install.integration.spec.ts`「漏给目录、给了别的应用的目录：在执行任何平台脚本之前停止，写明登记过的是哪几个实体，库里没有任何变化」。
- AC#5：`install-host.integration.spec.ts`「装上团队 SQL 与协作包的每一份迁移」那一条（宿主先登记过自己的实体）与「宿主自己登记过实体的库（US-344）」那一条；连库之前就拒绝见 `install-application.integration.spec.ts`「命令行：宿主模式给了应用目录（AC#5）、目录不在或写法不对，都在连接数据库之前报错」。
- AC#6：`install-application.integration.spec.ts`「应用里有一个读成员数据却不核对邮箱验证的函数：安装失败并点名，库里没有留下它；修好之后再装能通过」。
- AC#7：商城服务的 `catalog-publish.integration.spec.ts` 的「记录标识与数据模式（AC#7、AC#8）」「公开商品的售价放不进投影（评审）」两组核对三种拒绝的提示文字与原因，「两个工作台并发合并同一个新标识（…）：恰好一次成功」核对一成一败；`packages/rx-collaboration/src/domain-free.spec.ts`「src 的非测试源码里没有商城的错误码与表名（含注释）」核对引擎的代码。名单有没有漏，由商城服务的 `rx-admin-template/packages/shop-server/tests/collaboration-package.spec.ts`「这些名字一个都不在里面，只有从旧版升级的说明例外」守着：它从商城现在的基线与迁移里读出每张表、每个实体、函数与错误码，到装着的协作包的每个文件里找。
- AC#8：商城服务的 `shop-upgrade.integration.spec.ts`。三版各跑「升级：原来就有的每一行都不变，定义与授权只有写明的有差异；平台事务提交时三个覆盖函数已经是原来的版本」「推送回执一条不少：推过的每一处改动各有一条；旧库里没有回执、升级时从日志补出来的，时间就是那条日志的更新时间」「再连装两遍：什么都不变；升级之前推过的再推一次，回执与当时一样，库里也不变」；这一版装的库另有「连装三遍：结构与每一行（含时间）都不变」。比较的范围是 `public`、`admin_private`、`rx_team` 里的函数、触发器、策略、视图、索引、序列与表的定义和授权，加上实时消息的策略；允许有差异的每一个都列在文件开头，拆分前最后一版只有平台的协议标记 `rx_server_protocol()` 一个。反例是「应用基线漏掉一个函数替换：平台事务提交时那个函数换回了平台的默认，别的照旧，比得出来」与「视图、实时消息的策略、索引、序列的授权、表的行级安全各改一处：摘要都认得出来是哪一个」。有人在用时升级、退回、撤掉商城在商城服务的 `install-upgrade.integration.spec.ts`。
  - 旧库用 `rx-admin-template/packages/shop-server/tests/fixtures/shop-releases/` 里存下来的安装文件造，不读 git 标签；来源提交与每个文件的 sha256 写在 `releases.json`，由 `shop-releases.spec.ts` 核对内容。「拆分前最后一版」是 `ad105860d`，商城分出去（PR #95）之前 `main` 上的最后一个提交；T09 在它之前改的两个商品触发器函数由 `v0.0.31`、`v0.0.33` 两版覆盖。
- AC#9：`released-upgrade.integration.spec.ts`，`v0.0.31` 与 `v0.0.33` 装的库各跑一遍：「重跑一次安装就升好：平台事务提交时三个覆盖函数已经是原来的版本；原来就有的每一行都不变，也没有发实时消息；安装集核对通过」「升级之前推过的改动再推一次认得出来；按区拉取的结果就是业务表」「再装两遍：什么都不变」「照手册退回旧版的平台 SQL 用了一阵，再升级：…」。
- AC#10：包里没有商城的文件，每次打包都核对，反例见 `packages/rx-collaboration/tests/package-manifest.spec.ts`「带上商城的任何一个文件都报出」那一条；`exampleMigrations` 还在、是空清单，由 `pnpm nx run rx-collaboration:pack-consumer` 从装好的包里核对，CI 的 extras job 跑它。

## 技术笔记

做法、先后与直接搬文件会坏在哪里，见[拆分计划](../../../rx-admin-template/requirements/plans/standalone-repository-tasks.md)的 T08～T10 与 T12。要点：

- 没有迁移执行记录，每次安装都把全部文件重跑一遍，所以应用的迁移也必须可以重复执行。
- 应用基线只能新增条目；唯一的例外是上面两个平台函数的摘要。带回哪些函数取自同一份基线，不另列清单。

## 实现文件

- `packages/rx-collaboration/src/server/install.ts`、`application.ts`、`install-check.ts`、`migrate.ts`、`bootstrap.ts`
- `packages/rx-collaboration/src/server/team-extension.ts`、`team-database.ts`、`src/team-commands/errors.ts`、`src/messages.ts`
- `packages/rx-collaboration/supabase/`
- `rx-admin-template/packages/shop-server/shop/` — 商城的应用目录
- `packages/rx-collaboration/tests/fixtures/sample-application/` — 示例应用
- `rx-admin-template/packages/shop-server/tests/fixtures/shop-releases/` — 带商城的三个旧版本的安装文件
- `rx-admin-template/packages/shop-server/src/server/shop-upgrade.integration.spec.ts`、`packages/rx-collaboration/src/server/released-upgrade.integration.spec.ts` — 旧库升级的证明
- `scripts/audit/collaboration-consumer.mjs` — 核对包里的 `exampleMigrations`

## References

- [epic-019](../../epics/epic-019-collaboration-package-delivery.md)
- [协作包 README「装进别的仓库」](../../../packages/rx-collaboration/README.md#装进别的仓库)
