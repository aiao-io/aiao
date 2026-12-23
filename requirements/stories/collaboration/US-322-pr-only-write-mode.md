---
id: US-322
title: 仅经 PR 写入：实体声明写入模式，共享数据只能经绑定候选的审核与原子合并改变
status: Done
priority: High
epic: epic-017-pr-only-team-data
created: 2026-11-28
updated: 2026-12-19
tags: [collaboration, permission, supabase, review, merge]
---

# 用户故事：仅经 PR 写入

## 作为/我想要/以便

**作为** 需要「改动先审后合」的团队数据应用开发者（主数据、配置、价目表这一类）
**我想要** 给实体声明写入模式「仅经 PR」：本地写只进任务分支；共享数据只能经数据 PR 改变——服务端生成不可变的合并候选，检查与审核都绑定这个候选，有合并权的成员原子合并
**以便** 管理员与合并者也绕不过审核直写共享数据，换一个应用不必重写一遍 Admin 协作包的领域引擎

## 立项

2026-12-18 owner 决定把 Admin 协作包的服务端与领域引擎迁到平台，本故事随 [epic-017](../../epics/epic-017-pr-only-team-data.md#解锁记录) 解锁，按同日冻结的[三项决策](../../epics/epic-017-pr-only-team-data.md#已冻结的决策)实现。前置 [US-321](US-321-supabase-commit-exchange.md) 与 [US-239](../adapter/US-239-supabase-team-membership-realtime.md)。

## 现状

1. **平台只有直写。** Supabase 推送经 `rx_mutations` 按 RLS 直写业务表，有 `edit` 的成员就能改共享数据（[US-234](../adapter/US-234-supabase-tenant-member-permissions.md)）。[epic-015](../../epics/epic-015-identity-scoped-sync.md) 的写入模式目标里「仅经 PR **尚无故事认领**」，[US-029](../core/US-029-rbac-owner-role-permission.md) 把它列在范围外、待另立故事。
2. **Admin 协作包有完整实现。** PR → 候选（服务端三方字段合并 [`mergeRecords()`](../../../rx-admin-template/packages/collaboration/src/records.ts) 加合并前检查，绑定合并基 B、来源头 S、目标头 T、冲突选择与规则版本）→ 审核（多阶段、要求修改阻塞、批准随权限代次失效、不能自审）→ 合并（`governance.ts` 重算结果与候选比对，一个事务写共享记录、键索引、共享头、变更、审计、回执与广播）。检查由 schema 清单驱动（`describeEntityFields()` 生成），协作包的非测试源码不含任何业务实体名。

## 范围边界

### In Scope

- **写入模式声明**：实体声明「仅经 PR」；推送、直写 RPC 与离线重放对它一律拒绝，本地写只进任务分支的工作树。
- **数据 PR 生命周期**：创建、追加提交、关闭与重开；候选由服务端生成且不可变；B / S / T、冲突选择或规则版本任一变化，候选、检查与批准一起过期（Admin C04）。
- **审核聚合与唯一写入口**：按 Admin C05 聚合批准与阻塞；共享数据、共享头与合并审计只在合并事务里写（Admin C06）。
- **合并规则平台给默认、应用可配**（epic-017 决策 3）：默认取 Admin 现行规则（要求修改阻塞、不能自审、批准随权限代次失效）；审批阶段、主干保护档位与保留已有批准的开关（默认关）由应用按工作台配置；任何配置都不放宽候选绑定、审核聚合与唯一写入口（C04～C06）。
- **三方字段级合并与冲突裁决**：平台今天只有单向覆盖合并（epic-014 非目标），本故事补齐。
- **schema 清单驱动的检查**：必填、唯一、引用、取值；新 schema 版本必须让现有共享数据全部通过。
- **回到各端**：合并产生的共享提交经 US-321 的下载回到各端的共享分支。

### Out of Scope

- 多级审批的配置界面、通知中心与审核人自动分配（应用自己做）。
- 字段级权限与脱敏。

## 验收标准

| #   | 前置条件                                           | 操作                           | 预期结果                                                           | 状态 |
| --- | -------------------------------------------------- | ------------------------------ | ------------------------------------------------------------------ | ---- |
| 1   | 实体声明仅经 PR，调用者有 `edit` 与 `merge`        | 经推送或直写 RPC 改共享数据    | 被拒；共享数据、共享头与审计都不变                                 | ✅   |
| 2   | 任务分支有提交                                     | 创建 PR 并生成候选             | 候选不可变，记下 B / S / T、冲突选择、结果摘要与规则版本           | ✅   |
| 3   | 审核者批准候选 C1 之后，合并者把冲突结果改成别的值 | 重新生成候选并请求合并         | 得到 C2；C1 的批准与检查不能授权 C2（Admin C04 的回归例）          | ✅   |
| 4   | 有未解除的要求修改，或批准人已失去审核权           | 请求合并                       | 拒绝，给出阻塞原因                                                 | ✅   |
| 5   | 合并条件全部满足                                   | 合并                           | 共享数据、共享头、合并提交、审计与回执一起提交；任一步失败整笔回滚 | ✅   |
| 6   | 同一幂等键重试已成功的合并                         | 再次请求                       | 返回原回执，不重复合并；同一键配不同候选被拒                       | ✅   |
| 7   | 新 schema 版本会让现有共享数据不合法               | 登记新版本                     | 拒绝，列出不合法的记录                                             | ✅   |
| 8   | Angular / React / Vue                              | 对同一权限矩阵跑同一组用户流程 | 入口、拒绝语义与服务端结果一致                                     | ✅   |
| 9   | 应用把审批配成两个阶段，并打开保留已有批准的开关   | 走一遍 AC#3 的场景             | 两个阶段都批准才能合并；C1 的批准照样不能授权 C2                   | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：

- 包：沿用 `packages/rx-plugin-team` 与三端绑定（epic-017 决策 2）。主入口新增写入模式声明（插件选项 `prOnly`、`writeModeOf()`、`trunk`）、数据 PR 的客户端 `TeamPullClient`、PR 会话 `TeamPullSession`（状态流给三端订阅）与 `teamSchemaOf()`（由实体声明生成 schema 清单）；`./server` 新增领域引擎（`registerTeamSchema`、`setTeamMergePolicy`、`createTeamPull`、`generateTeamCandidate`、`reviewTeamPull`、`mergeTeamPull`、`setTeamPullState`、`readTeamPull`、`listTeamPulls` 与请求体解析）、三方字段级合并 `mergeTeamRecords`、schema 清单驱动的检查 `checkTeamRecords`、审核聚合 `aggregateTeamReviews`，PostgreSQL 存储扩成 `TeamPullDatabase`（`pgCommitDatabase` 交出的就是它），命令入口在提交交换的同一个处理函数上加了工作台与 PR 的路由（同一套验签、错误码与上报）；新子路径 `./testing` 交出内存里的命令入口 `memoryTeamServer()`（真的引擎与处理函数，存储在内存里）、`MemoryTeamDatabase` 与造提交的 `teamTestCommit()`。参考 SQL `sql/07-pulls.sql`：工作台、schema 历史、主干内容、主干上的提交、PR、候选、审核、审计与 PR 回执九张表（`rx_team`，客户端没有任何权限，命令入口的角色对候选、审核与审计只读只追加），命令入口锁团队行、读成员与发通知的三个定义者函数。三端绑定 `useTeamPull`（`rx-plugin-team-{angular,react,vue}`，字段同名同义）。登记进 `requirements/api-baseline/`（只新增）与包组合的生成物。
- 单测：`src/__tests__/pull-records.spec.ts`（三方合并逐条对齐 Admin `mergeRecords()`：单侧改动、C04 回归例的三种选择、删除与 `null`、系统字段、整条记录冲突与手动整条取值、选择重复或不是冲突；单元正反向应用；增量、合并提交的单元与摘要指纹）、`pull-checks.spec.ts`（清单形状、必填、唯一、引用、悬空引用、取值、清单外的实体与字段）、`pull-rules.spec.ts`（要求修改阻塞与解除、批准不计数的各种情形、直接合并档、两阶段归入与批准的门、保留已有批准、回避名单、审核修订号、档位）、`pull-engine.spec.ts`（经内存存储逐条对 AC#1～#7、#9，合并的每个写入步骤逐一注入失败验整笔回滚）、`pull-handler.spec.ts`（路由、状态码、请求体校验）、`pg-pull-store.spec.ts`（锁与成员的函数、来源链的各种判定、包含查询后的规范化复筛、语句与参数）、`pulls.spec.ts`（客户端经内存命令入口、会话状态流与命令、`teamSchemaOf()`、`prOnly` 的声明与推送到主干的本机拦截）；US-321 的单测随存储接口与路由的改动更新后全部照过。复验：`pnpm nx run-many -t lint test build typecheck -p rx-plugin-team rx-plugin-team-angular rx-plugin-team-react rx-plugin-team-vue`。
- 两个入口：`pnpm nx run rx-plugin-team:test-runtimes` 把 `commit-handler.spec.ts` 与 `pull-handler.spec.ts` 打包一次，在 Node 与 Supabase Edge Runtime v1.74 里各跑一遍，用例名单一致、全部通过。
- 真栈：`pnpm nx run rx-plugin-team:test-stack` 起一次性 Supabase 栈，装本包 `sql/01～07`（各装两遍，验幂等），命令入口以 Node（`node:26-slim`）与 Edge Function（`supabase/edge-runtime` v1.74）两种形态部署进栈的网络。`src/__tests__/stack/pulls.stack.spec.ts` 对两个入口各跑一遍 AC#1～#7、#9（`describe.each`，各用自己的分区）：设备是真实的 AiaoRx（PGlite 内存库 + 历史 + 工作树 + 团队插件，`prOnly` 声明价目表实体），任务分支经 `TeamCommitSync` 推送，数据 PR 经 `TeamPullClient`，合并的共享提交经 `rx_team_commit_page()` 下载回别的设备；服务端写了什么以迁移所有者数行为准。同一个文件里还有一条锁顺序的并发用例：往 PR 的来源引用上传与合并这个 PR 同时进行——借一个锁住工作台表的在途事务，让上传停在持有来源引用的咨询锁之后、合并停在持有团队行与 PR 行之后，再放行——上传成功、合并按来源头已变报 `stale`，没有死锁（团队行改用 `FOR NO KEY UPDATE` 之前，上传写提交时外键要的 `KEY SHARE` 等合并的团队行锁、合并等上传的引用锁，PostgreSQL 报 `40P01`）。同一次运行里 US-239、US-321 的真栈用例照过。跑完删掉入口容器、整栈 `down -v`。
- 真栈 Node 入口偶发连不上：`pulls.stack.spec.ts` 里 Node 入口的用例偶尔报 `unavailable`（「连不上命令入口」，客户端的 fetch 本身失败），每次是不同的用例，Edge Function 入口从不。加临时诊断重复跑 `test-stack -- pulls` 四次，一次复现：客户端错误的原因是 `UND_ERR_SOCKET`（`other side closed`），请求发出时距上一次从这个入口收到响应 6165 ms；入口容器一直在运行（退出码 0、没有 OOM、重启 0 次），日志里这条连接在请求发出前约 130 ms 以空闲 6014 ms 被服务端关掉，即 `node:http` 默认的空闲长连接 5 秒加 1 秒余量。那一轮 28 次关连接里只有这一次是服务端关的，其余都是客户端在空闲 3～5.3 秒时自己关。测试进程里 PGlite 让事件循环一次卡 2～5 秒，主机 Node 26.13.1 自带的 undici 8.12.4 的空闲计时器按 tick 计、事件循环卡住时跟不上真实时间，复用前也不对照时钟，于是把服务端正要关的连接拿去发请求。Edge Runtime 不在空闲 6 秒时关连接，所以那边不出现。单独复现：`node:26-slim` 里只有 `node:http` 的服务，主机上的 fetch 在两次请求之间把事件循环卡到空闲 5985～6010 ms（步长 1 ms），26 轮里 5 轮同样报 `other side closed`；空闲期 65 秒的同一服务与 Edge Runtime 各 26 轮都没有失败。修法见 US-321 验收证据「Node 入口的服务器参数」。修后带诊断跑一次 `-- pulls`：Node 入口的请求全部走 3 条长连接，用例跑完之前没有一条被服务端关掉；之后整套 `pnpm nx run rx-plugin-team:test-stack` 连跑三次全绿。
- AC#1 ✅：有 `edit` 与 `merge` 的成员在本地主干上提交之后推送，团队插件在发出之前以 `forbidden`（`protected_ref`）拒绝；绕过插件直接上传同样被命令入口以 `forbidden`（`protected_ref`）拒绝；以他的会话经 PostgREST 写 `rx_team` 的主干内容、引用与审计表，改只读投影 `rx_team_refs`，调发通知与锁团队行的函数，全部报错。前后这个分区的主干内容、提交、主干修订号、PR、候选、审核、审计与回执的行数不变。日志同步推送与离线重放：声明为仅经 PR 的实体在本库上的生效同步配置有远端时插件拒绝创建，生效配置按本实例的解析器 `rx.entitySync` 判（实例覆盖 > 装饰器 > 数据库默认，推送调度用的也是这个解析器）：装饰器配了远端、继承数据库默认的远端、`syncOverrides` 给只在本机的实体配上远端都拒绝，装饰器配了远端而本实例覆盖成只在本机的放行（单测 `pulls.spec.ts`）；服务端也没有给客户端写共享数据的表或函数，推送没有可写的目标。
- AC#2 ✅：合并者对 C04 回归例的 PR 选择「取来源」生成候选：候选记下冲突选择、没有剩下的冲突、结果摘要（修改 1 条）、没有检查发现、schema 版本 1 与规则版本 1、生成者；库里的 B / S / T 与返回的一致，T 是当时的主干头；以命令入口的角色改候选被 PostgreSQL 拒绝（`permission denied`）；读回的 PR 里候选与生成时逐字段相同。
- AC#3 ✅：主干上价格为 100，作者的任务改成 120，另一条已合并的任务改成 110。不带选择生成的候选上是 100 / 120 / 110 的冲突；审核者批准选 120 的 C1 之后，合并者把结果改成 999 得到 C2：合并 C2 报 `blocked`（`approvals_missing`），按 C1 合并报 `stale`，合并者批准 C2 报 `forbidden`（`self_review`，手动填写取值的人回避）；审核者批准 C2 之后合并成功，另一台空设备拉取主干，价格是 999。
- AC#4 ✅：一名审核者要求修改、另一名批准之后合并报 `blocked`（`changes_requested`，带要求修改的审核者）；有 `manage` 与 `review` 的管理员写理由撤销之后，管理员经成员命令撤掉批准人的 `review`，合并报 `blocked`（`approvals_missing`）；恢复他的 `review` 之后仍是 `approvals_missing`（权限代次变了，旧批准不复活）。
- AC#5 ✅：在审计表上装一个只对这个分区报错的触发器，合并报 `internal`，主干内容、提交、主干修订号、PR 状态、候选、审核、审计与回执的行数与合并之前完全相同；拆掉触发器再合并：主干内容 1 条、合并提交 1 个（种类 `merge`、作者是合并人、父是原主干头与来源头）、主干修订号加一、PR 已合并、合并审计 1 条（合并人与合并提交）、回执 1 条，一起提交。单测另对合并的写提交、写主干内容、推进主干、改 PR、写审计、记回执各步逐一注入失败，内存库状态逐字段不变。
- AC#6 ✅：同一幂等键重试已成功的合并返回逐字段相同的回执，各表行数不变；同一键配另一个候选报 `idempotency`。幂等键按调用者区分：作者先拿 `merge-<PR>-<候选>`（会话合并用的键，团队里谁都推得出）建了另一个 PR，合并者经 `TeamPullSession.merge()` 照常合并，库里这个键有作者与合并者各一条回执；作者以同一个键重发同一请求拿回原来的 PR，换了请求报 `idempotency`。单测另覆盖别的成员以合并者的键发合并，按他自己的新请求处理（PR 已合并，报 `state`），拿不到合并者的回执。
- AC#7 ✅：共享数据里有一条币种为 USD 的价格，登记把币种限成 CNY 的版本 2 报 `invalid`（`schema_violations`），列出这条记录（实体、主键、`value`、`currency`）与总数 1，工作台仍是版本 1；合规的版本 2 登记成功。
- AC#8 ✅：三端绑定 `useTeamPull` 各有同名同断言的一组用例（`use-team-pull.spec.ts`），服务端结果来自 `@aiao/rx-plugin-team/testing` 的内存命令入口（真的领域引擎与处理函数）：挂载当场入口全关；同一权限矩阵（作者、审核者、合并者、只读成员）各自看到的入口；只读成员生成候选被拒（`forbidden` / `needs_steer`）、缺批准时合并被拒（`blocked` / `approvals_missing`），错误进状态；审核者批准、合并者合并之后主干推进到合并提交、作者看到已合并；卸载后退订。浏览器级的三端 e2e 不在本故事新增（演示应用没有接数据 PR，见「已知边界与遗留风险」），PR #12 的 CI 照常跑三端既有 e2e。
- AC#9 ✅：工作台配成两个阶段（业务：审核者或管理员；财务：只有财务）并打开保留已有批准，走 AC#3 的场景：财务先批准报 `blocked`（`stage_waiting`，在等业务）；只有业务批准时合并报 `approvals_missing`；两个阶段都批准 C1 之后，C2（手动填写 999）的批准归属是它自己、不沿用 C1 的批准，合并报 `approvals_missing`，C2 补齐业务一个阶段仍报 `approvals_missing`，两个阶段都批准 C2 才合并。开关的正面同样在真栈上验：两个阶段都批准 C1（取来源）之后，管理员另一条只新增价格的任务合并、主干前进，同样选择生成的 C2 沿用 C1 的批准归属、没有阻塞原因，直接合并——C1 的冲突选择是从 jsonb 列读回的，对象的键序与新请求里的不同，比较按字段、不看键序。单测另覆盖开关关着时不沿用，以及读回候选时按 jsonb 的规则重排键序的内存库上同样沿用。
- 回归基线：`pnpm nx run admin-collaboration:test` 与 `admin-collaboration:test-integration`（PostgreSQL 集成）通过；Admin 三端全栈 e2e 由 PR #12 的 CI 验证。
- **后续（ADMIN-US-290 阶段 C 构建计划 P1，纯增量）**：建 PR 可以带客户端选定的 PR 标识 `pullId`（1～128 位字母、数字、下划线与连字符）。这个分区里已有同标识的 PR（打开、关闭或已合并）即 `state`（`pull_id_taken`，带这个标识），在团队行的锁下、`pull_exists` 之后明确核对，不靠主键冲突（平台表上的 `23505` 会被当成可重试的 `unavailable`）；不带时照旧由服务端生成 UUID，请求指纹不变。PR 标识的口径 `isTeamPullId` 随之从至多 64 位放宽到至多 128 位，命令入口的 `pulls/:pullId` 路径、PR 列表的游标与审计的筛选按同一口径，客户端选定的标识因此都能读到、翻到；`TeamPullClient.create` 的请求可带 `pullId`。本故事的其余规则不变。用例：`pull-id.spec.ts`（解析：带了原样交回、不带时不出现，空串、带空格、129 位、非 ASCII、数字与 `null` 以 `invalid` 拒绝且 `field` 为 `pullId`；建 PR 用这个标识、候选挂在它上面、同一操作 ID 重发原样交回而换了标识即 `idempotency`；标识被打开、关闭、已合并的 PR 用过都是 `pull_id_taken` 且状态逐项不变；同一来源仍先报 `pull_exists`；128 位的标识翻页时游标带着它，放宽之前这一例失败；`TeamPullClient` 把它原样带给命令入口），`pull-handler.spec.ts` 经命令入口建 128 位标识的 PR、按路径读到、129 位的路径 404、用过的标识 409（`test-runtimes` 在 Node 与 Supabase Edge Runtime 上各跑一遍），真栈 `composite.stack.spec.ts`「ADMIN-US-290 P1」两个入口：关闭的 PR 的标识再用回 409、各表行数不变，库里 PR 行的标识就是客户端给的。
- **后续（ADMIN-US-290 阶段 C 构建计划 P4，产品负责人拍板的 Admin [D-44](../../../rx-admin-template/requirements/decisions.md#d-44阶段-c-放宽平台的标题理由与阶段名上限)，只放宽）**：PR 的标题（建 PR、一步送审、一键合并与改标题）从至多 200 个字符放宽到至多 10000 个字符，审核与撤销「要求修改」的理由（批准并合并的理由同审核）从至多 2000 个字符放宽到至多 10000 个字符，与 Admin 现行的上限一致；空白标题、含 NUL 照旧被拒，本故事的其余规则不变。用例：`parse-limits.spec.ts`（三种标题与三种理由都是 10000 个字符照收、10001 个字符以 `invalid` 拒绝且 `field` 指到 `title` / `reason`；经引擎建 10000 个字符标题的 PR 并合并，合并提交的说明照旧是 `合并数据 PR：<标题>`），真栈 `stages.stack.spec.ts`「ADMIN-US-290 P4」两个入口：10000 个字符的标题与要求修改的理由照收、库里的长度都是 10000，10001 个字符的标题回 400。
- **后续（ADMIN-US-290 阶段 E2，Admin [D-55](../../../rx-admin-template/requirements/decisions.md#d-55审核者失去审核权之后他的退回修改不再拦着合并待产品负责人确认)，待确认；纯增量）**：命令入口多了选项 `onlyActiveReviewersBlock`，默认关。不打开时照旧按 C05：要求修改过的审核者失去审核权之后，他的要求修改照样阻塞，等有 `manage` 与 `review` 的成员撤销。打开之后，它在审核者不再是带 `review` 的有效成员期间不阻塞，也没有可撤销的（`nothing_to_dismiss`）；他恢复审核权之后重新阻塞，只是权限代次变了照样阻塞，审核记录一条不改。`teamCommitHandler`、`teamCommitHandlerFromEnv` 与 `memoryTeamServer` 都收它，领域引擎经 `TeamPullContext` 的同名字段收它；聚合只有 `aggregateTeamReviews()` 一份，读 PR、PR 列表与审核收件箱、批准、合并、批准并合并、自动合并、审核事件的 `aggregate` 与交给 `mergeBlockers` 的状态因此同一口径。上传不聚合审核，`uploadTeamCommits()` 没有这个选项；参考 SQL 里没有聚合审核的函数，不受影响。用例：`pull-rules.spec.ts`「onlyActiveReviewersBlock」（原有的「失去审核权的审核者留下的要求修改照样阻塞」一字未改），`lost-reviewer.spec.ts`（默认不变；打开之后的读 PR、列表、合并、撤销、批准并合并、自动合并、收件箱与扩展的推导；内存命令入口与按环境装配的命令入口都收它）；真栈 `pulls.stack.spec.ts`「后续 onlyActiveReviewersBlock」两个入口经 `/active-reviewers` 之下打开了选项的命令入口。
- **后续（ADMIN-US-290 阶段 E2，只改快慢）**：命令入口锁成员用的 `rx_team.pull_members()`（`sql/07-pulls.sql`）按主键核对账号，不再每条命令读完整张 `auth.users`；哪些成员算有效成员不变，用户标识不是 uuid 的照旧不算、不报错。已装的库要重跑这个文件。真栈用例：`member-rules.stack.spec.ts`「命令入口锁成员时按主键核对邮箱……」。

## 技术笔记

- 审核权与合并权的判定依赖成员与权限（[US-239](../adapter/US-239-supabase-team-membership-realtime.md)）；撤权与批准、合并要按同一个锁顺序裁决（Admin D-09 第 2 条：治理行 `FOR SHARE` / `FOR UPDATE` → PR 行 → 引用行）。
- 引擎按 epic-017 决策 1 原样上移（TypeScript，Edge Function 与 Node 两个入口共用）；Admin 的单测、PostgreSQL 集成用例与三端协作 e2e 是现成的回归基线。

### 实现时定下的设计（替 owner 定，可改）

- **「仅经 PR」按工作台声明，服务端是边界。** 一个分区登记了工作台（schema 清单与合并规则），清单里的实体就是仅经 PR：主干（默认 `main`）只经合并命令推进，上传推进主干一律 `forbidden`（`protected_ref`），只在主干还不存在时收一个空的根（所有任务分支的共同起点，不是业务数据）；没登记工作台的分区照 US-321 不受影响。客户端在团队插件上声明（`prOnly: { entities, trunk }`）：声明了的实体在本库上的生效同步配置不能有远端（按 `rx.entitySync` 判，继承的数据库默认与 `syncOverrides` 都算；有远端插件拒绝创建，日志同步的推送与离线重放因此不会带上它们），推送到主干在发出之前就被拒，`writeModeOf()` 给界面判断。本地写入不在核心拦截（核心没有按分支拦写的挂点，不为此加核心导出）：主干分支上的本地提交推不上去，只能另存为任务分支。
- **主干内容物化在服务端**（`rx_team.records`，主干头上每条记录的字段，只由合并按合并提交的单元改写），三方内容只推导两侧改到的记录：T 读主干内容；B 是 T 倒着撤掉 B 之后主干第一父链上各个合并提交的单元；S 是 B 加上任务提交的单元。共同起点 B 是来源头沿第一父往回碰到的第一个主干第一父链上的提交（`rx_team.trunk_commits` 的主干序号，分区的根记作 0）；先碰到随别的合并进了主干的侧枝（在合并过的任务分支上继续提交）时找不到可信的共同起点，报 `ancestry`（`already_merged`），要从主干头开新分支——不猜、不降级（C04）。
- **三方合并的一处平台化修订**：来源完全没动的记录（含系统字段）直接取目标，不走 Admin「来源与目标业务字段相同取来源」那一支——否则来源一侧旧的 `updatedAt` 会在合并提交里盖掉主干上的。其余规则与 `mergeRecords()` 相同；记录换成（命名空间、实体、主键）三元组，冲突与选择按这个位置加字段（整条记录时为 `null`）定位，取值是任意 JSON（落库形态原样）。
- **检查只认清单**：`required`、`unique`、`references`、`values` 四种规则，加上清单外的实体与字段（系统字段默认 `id` 与审计字段，可按实体改）。生成候选与合并只查改到的记录（唯一与引用经「合并结果的视图」查：改到的取结果，其余取主干内容），登记新版本查全部主干内容。`teamSchemaOf()` 由实体声明生成清单：非空且无默认值即必填，`unique`、`enum` 照抄，多对一 / 一对一关系生成 `<关系名>Id` 的引用。
- **合并规则可配的范围**：审批阶段（先后排列，名字、所需人数、可选的指定审核人）与保留已有批准的开关（默认关，零个阶段时不能开；规则版本、schema 版本、B、S 或冲突选择任一不同，或两份候选相对各自主干头的修改不逐项相同，都不沿用）；档位由阶段推出（`direct` / `review` / `staged`）。不可配：候选绑定与过期、要求修改阻塞（审核者失去审核权后照样阻塞，C05「遗留的要求修改仍待显式解除」）、回避名单（PR 作者、来源提交的作者、当前候选上手动填写取值的人）、批准随权限代次失效、唯一写入口。应用可以在命令入口上给 `defaultPolicy`，作为第一次登记时的规则；之后由 `manage` 成员按工作台改，每次改规则版本加一并写审计。批准按服务端接受的先后归入阶段（Admin `stageAssignment()` 的顺序规则，阶段的前置简化成「前面的阶段都凑齐」）。
- **锁顺序整合**：数据 PR 的每条写命令先锁团队行（`FOR NO KEY UPDATE`，经定义者函数 `rx_team.pull_lock()`）、再锁相关成员行（`FOR SHARE`）、再锁 PR 行、最后锁引用（与上传同一把事务级咨询锁，按名字排序）。成员与邀请命令也先锁团队行（同样 `FOR NO KEY UPDATE`），撤权与批准、合并因此按同一把锁裁决（Admin D-09 第 2 条）。团队行不用 `FOR UPDATE`：`rx_team.commits`（以及工作台表）的外键引用团队行，上传写提交时外键检查对团队行取 `KEY SHARE`，与 `FOR UPDATE` 冲突——上传持着成员行与来源引用的咨询锁去写提交，改权限、退出、接受邀请持着团队行去锁那一行成员，合并持着团队行去锁来源引用，两边互相等待即死锁（`40P01`）；`FOR NO KEY UPDATE` 之间照样互斥，与 `KEY SHARE` 不冲突。上传仍不显式锁团队行（US-321），只与合并在引用上排队、与撤权在成员行上排队。命令提交时团队修订号加一，在同一个事务里向团队频道发 `changed`（`pulls`、`refs`、`workbench`）；上传之后仍不发——发就要锁团队行，上传就会与成员命令、合并串行。
- **幂等**：数据 PR 的每条写命令都带操作 ID（客户端不给时随机生成），回执存 30 天（`rx_team.pull_operations`，与上传同一保留期与清理写法）；重放之前先确认调用者仍是团队的有效成员（C06「先验证调用者当前有权读取结果」）。`TeamPullSession.merge()` 的操作 ID 由 PR 与候选决定，重试同一个候选就是同一个键。回执按调用者区分（主键是分区 × 调用者 × 操作 ID，查回执也带调用者）：合并的键团队里谁都推得出，别的成员先用它发了别的命令只是他自己的回执，挡不住合并人；同一调用者以同一个键换了请求仍报 `idempotency`。早先装的表主键不带调用者，`07-pulls.sql` 重跑时换成新主键；过期回执的清理按行删，不按操作 ID 删。
- **读 PR 走命令入口**（`GET pulls/:pullId`），不走 RLS 投影：审核聚合、阻塞原因与调用者的入口都是 TypeScript 的同一份规则，读、批准与合并在服务端用同一个推导（`teamPullStatus()`），三端只显示服务端给的 `can`。

### 已知边界与遗留风险

- 演示应用没有接数据 PR（同 US-321），浏览器级的三端流程只在绑定包的绑定用例里跑（内存命令入口是真引擎），没有新增 e2e。
- 登记新 schema 版本读全部主干内容做检查，成本随共享数据线性增长；唯一检查经 `fields` 上的 GIN 包含查询，取值是数组或对象时包含是部分匹配，存储层按规范化的 JSON 再筛一遍。
- Admin 下一版规则（合并预览惰性重算、批准并合并、自动合并、接替、直接推送、讨论线程等，C07～C14）不在本故事；Admin 改用平台包是 roadmap 第 5 步，迁移时按契约的生效版本补齐。

## 实现文件

- `packages/rx-plugin-team/src/pull-protocol.ts` — 工作台、清单、规则、候选、PR、审核与入口的形状，默认规则与档位
- `packages/rx-plugin-team/src/pull-records.ts`、`src/pull-checks.ts`、`src/pull-rules.ts` — 三方字段级合并、schema 清单驱动的检查、审核聚合（纯模块）
- `packages/rx-plugin-team/src/pulls.ts`、`src/plugin.ts`、`src/commit-sync.ts` — 客户端、PR 会话、`teamSchemaOf()`、`prOnly` 声明与推送到主干的本机拦截
- `packages/rx-plugin-team/src/server/pull-*.ts`、`pg-pull-store.ts`、`commit-handler.ts`、`commit-engine.ts` — 领域引擎、请求体解析、候选计算、状态推导、存储接口与 PostgreSQL 实现、命令入口的路由、上传对主干的保护
- `packages/rx-plugin-team/src/testing/` — 内存里的命令入口与存储（`./testing`）
- `packages/rx-plugin-team/sql/07-pulls.sql` — 参考 SQL
- `packages/rx-plugin-team/src/__tests__/lost-reviewer.spec.ts` — `onlyActiveReviewersBlock` 的用例
- `packages/rx-plugin-team/src/__tests__/stack/pulls.stack.spec.ts`、`scripts/stack.mjs` — 真栈验收
- `packages/rx-plugin-team-{angular,react,vue}/src/use-team-pull.ts` — 三端绑定
- `packages/rx-plugin-team/README.md`、`website/docs/adapters/supabase.md`（及英文版）— 文档

## References

- [Admin 协作契约 C04～C06](../../../rx-admin-template/requirements/collaboration-contract.md)
- [US-321 Supabase 上的提交图远端交换](US-321-supabase-commit-exchange.md)
- [epic-015 写入模式目标](../../epics/epic-015-identity-scoped-sync.md)
