---
id: US-321
title: Supabase 上的提交图远端交换：服务端存提交与引用，按预期头上传、分页下载，跨设备保留提交身份
status: Done
priority: High
epic: epic-017-pr-only-team-data
created: 2026-11-28
updated: 2026-12-19
tags: [collaboration, working-tree, supabase, commit-graph]
---

# 用户故事：Supabase 上的提交图远端交换

## 作为/我想要/以便

**作为** 想让团队成员在多台设备上续作同一份草稿的应用开发者
**我想要** 平台提供提交图的服务端一半：提交与引用存在 Supabase，上传时校验父链、作者与内容指纹并按预期头比较交换，下载按页返回某个提交之后的提交
**以便** 第二台设备拿到的是原提交（ID、父链、作者、指纹都不变）；另一台设备先推进时上传被拒、可以另存为新分支；而不必每个应用自写一套服务端

## 立项

2026-12-18 owner 决定把 Admin 协作包的服务端迁到平台，本故事随 [epic-017](../../epics/epic-017-pr-only-team-data.md#解锁记录) 解锁；同日冻结 epic-017 的[三项决策](../../epics/epic-017-pr-only-team-data.md#已冻结的决策)：服务端用 TypeScript 引擎、Edge Function 与 Node 两个入口共用，客户端、服务端与 SQL 迁移放进一个新插件包加三端绑定，合并规则平台给默认、应用可配。前置是 US-239。

## 现状

1. **本地一半已交付。** epic-014 的 [US-319](US-319-remote-commit-import.md) 原样导入远端提交并快进分支头（含多父合并提交），`exportCommits()` 按交换记录形态导出；推送协议与服务端是 epic-014 的非目标。
2. **服务端只在 Admin 协作包里。** 上传校验在 Admin 的 `acceptChain()`（[`tasks.ts`](../../../rx-admin-template/packages/collaboration/src/server/tasks.ts)）：只收普通提交、父链连续、作者等于调用者、schema 版本一致、变更能应用到父内容；预期头不符返回 `diverged`，客户端另存为新任务。提交、提交变更与引用落在 `admin_private`，下载经只读函数 `admin_commit_exchange` 分页。
3. **日志同步给不了这些。** `rx_change` 按行记最终变化，拉取方把它落成本地写入；Admin 协作契约 C02 写明「不能将拉取到的实体变化重新记成拉取者的原始提交」。

## 范围边界

### In Scope

- 参考 SQL：提交、提交变更、引用三张表，按分区（如团队 × 应用）隔离，客户端只经 RLS 只读投影读取；引用按预期头比较交换推进。
- 上传：一批提交（父先于子）连同预期远端头，经命令入口（TypeScript 引擎，Edge Function 与 Node 两个入口共用）提交；服务端校验父链从预期头延续、作者等于真实会话、内容指纹按规范化变更集重算一致；同一操作重试返回原回执；预期头不符返回当前头。
- 下载：某个已知提交之后的提交，经 RLS 只读函数按页、父先于子返回，交换记录形态与 `importCommits()` 直接对接；不受 PostgREST `max-rows` 截断。
- 分叉：上传被拒之后，客户端按 `createBranchFromCommit()` 另存为新分支，以新的操作 ID 上传。
- 客户端入口：上传与下载在 epic-017 决策 2 的新插件包里，三端绑定各一个包、API 对称；会话与身份取自 [US-237](../adapter/US-237-supabase-session-layer.md) 的会话层。

### Out of Scope

- 数据 PR、候选、审核与合并（[US-322](US-322-pr-only-write-mode.md)）。
- 同一分支多人同时推进时的自动合并（Admin C03 首版同样不做）。
- 提交历史的保留与归档。

## 验收标准

| #   | 前置条件                                   | 操作                    | 预期结果                                                          | 状态 |
| --- | ------------------------------------------ | ----------------------- | ----------------------------------------------------------------- | ---- |
| 1   | 设备 A 在任务分支上提交两次并上传          | 设备 B 下载并导入       | B 上的提交 ID、父链、作者与指纹和 A 相同；B 的分支头快进到 A 的头 | ✅   |
| 2   | 一批提交因超时重试                         | 以同一操作 ID 再上传    | 返回原回执，不重复建提交；同一 ID 配不同内容被拒                  | ✅   |
| 3   | 设备 B 先推进了同一任务                    | 设备 A 以旧的预期头上传 | 被拒并返回当前头；A 另存为新分支后上传成功，原提交身份保留        | ✅   |
| 4   | 提交作者不是当前会话用户，或指纹与内容不符 | 上传                    | 被拒，服务端没有任何写入                                          | ✅   |
| 5   | 分支上的提交超过一页                       | 下载                    | 按页取完、父先于子，结果与一次性导出一致                          | ✅   |
| 6   | 调用者不属于该分区                         | 上传或下载              | 被拒或读到空，不泄露提交内容                                      | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：

- 包：沿用 US-239 建的 `packages/rx-plugin-team`（epic-017 决策 2 的插件包，名称在本故事定为 `rx-plugin-team`，理由见技术笔记）。主入口新增客户端 `TeamCommitClient`（上传、下载、读头）与 `TeamCommitSync`（接工作树的推送与拉取，状态流给三端订阅），插件 `commitSync()` 把本库的工作树接到服务端；`./server` 新增领域引擎（`parseTeamCommitUpload` / `uploadTeamCommits`）、fetch 风格的命令入口（`teamCommitHandler` / `teamCommitHandlerFromEnv`，Edge Function 与 Node 共用）、Node 适配 `teamCommitNodeListener` 与 PostgreSQL 存储 `pgCommitDatabase`，验签用 `@aiao/supabase-jwt`、错误上报用 `@aiao/error-reporting`，交换记录的解析、批次形状与指纹用 `@aiao/rx-plugin-working-tree/exchange`。参考 SQL `sql/06-commits.sql`：提交、提交变更、引用与幂等回执四张表（`rx_team`，客户端没有任何权限），命令入口的角色 `rx_team_commands`，只读投影 `rx_team_refs` 与下载函数 `rx_team_commit_page()`。三端绑定 `useTeamCommitSync`（`rx-plugin-team-{angular,react,vue}`，字段同名同义）。会话与身份：客户端默认从 `supabase.auth.getSession()` 取访问令牌，会话层（US-237）的 `session.client` 原样可传；命令入口本地验签取 `sub` 作调用者。登记进 `requirements/api-baseline/`（只新增）与 `requirements/package-graph.json`。
- 单测：`src/__tests__/commit-engine.spec.ts`（解析与核对：请求字段、批次上限、平台的严格解析与批次形状、合并提交不收、存不下的值、指纹；事务：回执重放与过期、预期头、链首接续、分区的根、已有提交按指纹判同一性、作者、分区隔离，被拒时内存库状态逐字段不变）、`commit-handler.spec.ts`（路由、验签、请求体上限、跨源、错误码与状态、意外错误只回 `internal` 并交给上报器、按环境装配）、`node-listener.spec.ts`、`pg-commit-store.spec.ts`（事务开合、连接归还、可重试错误换成 `unavailable`、参数与行的对应）、`commits.spec.ts`、`commit-sync.spec.ts`（分批、由内容决定的操作 ID、回执丢了之后从服务端已有的自己的提交接着传、逐页导入、排队与状态流）、`plugin.spec.ts`；三端 `use-team-commit-sync.spec.ts` 同名用例逐条对齐。复验：`pnpm nx run-many -t lint test build typecheck -p rx-plugin-team rx-plugin-team-angular rx-plugin-team-react rx-plugin-team-vue`。
- 两个入口：`pnpm nx run rx-plugin-team:test-runtimes` 把 `commit-handler.spec.ts`（引擎加命令入口，内存存储、WebCrypto 签的 HS256 令牌）打包一次，在 Node 与 Supabase Edge Runtime v1.74（Deno 2.1.4）里各跑一遍，用例名单一致、全部通过。
- 真栈：`pnpm nx run rx-plugin-team:test-stack` 起一次性 Supabase 栈（自己的 `SUPABASE_CI_ID`），只装本包 `sql/01～06`（各装两遍，验幂等），把命令入口以两种形态部署进栈的 docker 网络——Node（`node:26-slim` 里的 `node:http` + `pg`）与 Edge Function（`supabase/edge-runtime` v1.74，Deno + `pg`），都以 `rx_team_commands` 的成员连库、按栈的 JWT 密钥本地验签。`src/__tests__/stack/commits.stack.spec.ts` 对两个入口各跑一遍 AC#1～#6（`describe.each`，各用自己的分区）；设备是真实的 AiaoRx（PGlite 内存库 + 历史 + 工作树 + 团队插件），推送与拉取全部经 `TeamCommitSync`，服务端有没有写入以迁移所有者数四张表的行为准。另有一条锁的并发用例：上传与管理员撤掉同一人的 `edit` 同时进行——借一个锁住工作台表的在途事务，让上传停在锁住他的成员行之后、撤权停在锁住团队行之后等那一行成员，再放行——上传先完成、撤权随后生效（之后他上传被拒），没有死锁。跑完删掉入口容器、整栈 `down -v`。
- Node 入口的服务器参数：`./server` 新增 `teamCommitNodeServerOptions`（空闲长连接 `keepAliveTimeout` 65 秒，收齐请求头 `headersTimeout` 66 秒），README「部署命令入口」的 Node 示例与真栈的 Node 入口都把它交给 `createServer()`。`node:http` 默认空闲 5 秒（另加 1 秒余量）就关连接，客户端或代理复用空闲连接时正赶上服务端关它，请求在半路断掉，真栈上表现为 Node 入口偶发 `unavailable`（原因与复现见 US-322 验收证据「真栈 Node 入口偶发连不上」）。单测 `node-listener.spec.ts` 两条：常量本身；交给 `createServer()` 之后服务器照此设定、响应带 `Keep-Alive: timeout=65`，修之前红（读到 `node:http` 默认的 `[5000, 60000]`）。登记进 `requirements/api-baseline/rx-plugin-team.json`（只新增）。
- AC#1 ✅：设备 A 在任务分支上提交两次，`push({ ref: 'tasks/1', expectedHead: null })` 上传整条历史（启用时的基线 + 两个提交，基线成为这个分区的根）；设备 B 在空库上启用、建同名本地分支，`pull()` 下载并导入（本机的基线换成服务端那一份），两台设备 `exportCommits()` 的记录逐字段相同（ID、父链、种类、消息、作者、时间、内容指纹与落库形态的单元），B 的分支头是 A 的头，业务表里有两条笔记；`rx_team_refs` 读到的头与修订号一致。
- AC#2 ✅：同一个请求以同一操作 ID 再上传返回逐字段相同的回执，四张表的行数不变；同一 ID 配另一批提交（不同的预期头与内容）报 `idempotency`，行数不变。单测另覆盖换了调用者的同一 ID、回执过了 30 天按新请求处理，以及与原请求重叠的重试：回执在锁住引用之后才读，原请求在重试等引用锁期间提交时，重试拿到原回执而不是 `diverged`。
- AC#3 ✅：B 先把同一任务推进一个提交；A 以旧的预期头推送得到 `{ ok: false, reason: 'diverged', head: <B 的头> }`；A `createBranchFromCommit()` 从自己的头建分支、切过去，`push({ ref: 'tasks/3-alice', expectedHead: null, since: <共同起点> })` 成功，从服务端下载的那个提交与 A 本地导出的逐字段相同（父仍是共同起点、作者仍是 A）；原引用的头仍是 B 的。
- AC#4 ✅：B 上传作者是 A 的新提交报 `forbidden`（`details` 只有提交 ID）；A 上传改过补丁、没改指纹的提交报 `invalid`（`fingerprint_mismatch`）；两次之后这个分区四张表都是 0 行。
- AC#5 ✅：A 提交 104 次，整条历史 105 个提交按 100 个一批分两次上传（引用修订号 2）；`download()` 一页 40 个取三页（分别 40、40、25 个），每页父先于子、接在上一页最后一个之后，拼起来与 A 的一次性导出逐字段相同；B 按默认页（100 个）`pull()` 两页导入 105 个提交，`exportCommits()` 与 A 的相同，业务表 104 行。下载是一个 jsonb，不受 PostgREST `max-rows`（栈上 1000）截断。
- AC#6 ✅：不在团队里的用户上传报 `forbidden`（`details` 为空，不说分支在不在）、下载报 `forbidden`（`rx_team_commit_page()` 经 PostgREST 返回 `null`）、读头为 `null`、`rx_team_refs` 读到空、直读 `rx_team` 的表被 PostgREST 拒绝；只有 read 的成员上传被拒、能下载到同一批提交；邮箱未验证的成员上传与下载都被拒；之后这个分区的行数不变。
- 回归基线：本故事改了 working-tree 的导出（线性增量的快路，见技术笔记的复核），`pnpm nx test rx-plugin-working-tree`、PGlite 的 `worktree-conformance.spec.ts`、`pnpm nx run admin-collaboration:test` 与 `admin-collaboration:test-integration`（PostgreSQL 集成）通过；`rx-plugin-working-tree` 的分支覆盖率在改动前后都低于全局 90% 门槛（存量，本次略升）。Admin 三端全栈 e2e 由 PR #12 的 CI 验证。
- 合并的形状（给 US-322）：以迁移所有者在服务端写一个合并提交（第一父主干、第二父任务头、单元是任务相对主干的改动、指纹按平台函数算）并推进主干，`rx_team_commit_page()` 把两个侧枝提交与合并提交放在同一页（一页 1 个也不拆开）、侧枝在前；另一台设备一页一页 `pull()` 原样导入，业务表是主干加任务的三条笔记。

## 技术笔记

- Admin 的实现与证据是现成的参照：上传成本与历史长度无关（ADMIN-US-218 切片 C、D），读取函数不受 `max-rows` 截断（ADMIN-US-219）。
- 回执保留期与超期之后的处理在本故事实现时定，Admin 现为 30 天（引擎的 `receiptRetentionMs`）。
- 平台化之后每个使用方的每次推送都走 `exportCommits({ afterCommitId })`、读头走 `listCommits({ limit: 1 })`：[roadmap「working-tree 交换与重放路径评审顺延的项」](../../roadmap.md#working-tree-交换与重放路径评审顺延的项)里的增量导出水位与合并图分页，开工时按各自「何时必须处理」复核。

### 实现时定下的设计（替 owner 定，可改）

- **包名定为 `rx-plugin-team`，不改名。** 成员与实时（US-239）、提交交换（本故事）与数据 PR（US-322）都按团队分区、都在团队的权限之下，「team」覆盖得住；US-239 已经以这个名字建了包、三端绑定、package-graph 与 api-baseline，改名只有搬迁成本、没有语义收益。epic-017 决策 2 的名称随之落定。
- **分区是团队 × 应用**（`{ teamId, appId }`）：权限按团队（`team:<团队>` 作用域，与授权快照、团队频道同口径），同一个团队里的几个应用各有一张提交图。应用标识与团队标识同一种字符集，不另建应用表。
- **每个分区至多一个根**（唯一索引）：第一台设备上传的整条历史里的基线就是这个分区的根，之后的分支都接在服务端已有的提交上，US-322 的合并因此总有共同祖先；另一台设备带着自己的根来上传报 `ancestry`，它要先在空库上导入（与 US-319 的换根导入同一个前提）。
- **上传只收普通提交与根**：合并提交只由服务端写（US-322），上传里以 `invalid`（`merge_not_uploadable`）拒绝。新引用（`expectedHead` 为 `null`）的链首要接在服务端已有的提交上，就是 AC#3 的「另存为新分支」：`push({ ref: <新引用>, expectedHead: null, since: <分叉点> })`。批次里服务端已有的提交按指纹判同一性（相同跳过、不同 `conflict`），作者只核对新提交。
- **上限**：一批至多 100 个提交、请求体至多 4 MiB（与 Admin 相同），单个提交本身超过上限时客户端在发出之前就报 `limit`；不另设单提交的单元数上限——本地写路径没有这一条，设了就会写出传不上去的提交（roadmap「导入批次的量级上限」的取舍）。服务端拒绝存不进 PostgreSQL 的值（字符串里的 NUL、超过 128 位的 ID、四位数之外的年份），不等写库时报 500。
- **回执保留 30 天**（`teamCommitReceiptRetentionMs`，与 Admin 的 `receiptRetentionMs` 相同）：期内同一 ID 原样返回；过期之后按新请求处理，提交仍按提交 ID 去重，预期头已经前进时得到 `diverged`。过期回执由上传事务每次至多清 100 条（`SKIP LOCKED`，与 Admin 同一写法）。
- **客户端的操作 ID 由内容决定**（分区、引用、预期头与这批提交的 SHA-256）：超时重推不必记 ID，就是同一个；回执丢了而服务端的头已经是自己这一批里的提交时，从它之后接着传。远端头由应用记着（推送的回执、拉取的结果里都有），平台不持久化。
- **锁**：上传锁成员行（`FOR SHARE`，撤权的成员命令等它提交）、按引用与分区根各取一把事务级咨询锁，不显式锁团队行；但 `rx_team.commits.team_id` 引用团队行，写提交时外键检查对团队行取 `KEY SHARE`。成员、邀请与 PR 命令锁团队行用 `FOR NO KEY UPDATE`（US-322 的锁顺序整合），与 `KEY SHARE` 不冲突，所以上传与先锁团队行、再锁成员行的成员命令不会互等；若用 `FOR UPDATE`，上传持着成员行等团队行、改权限持着团队行等成员行，就是死锁。回执在锁住引用之后才读，同一操作 ID 重叠的重试等原请求提交、拿到原回执。上传之后不在团队频道发 `changed`：发就要推进团队修订号、锁团队行，与成员命令的锁顺序一起随 US-322 的锁顺序整合定。
- **命令入口的数据库角色**是 `rx_team_commands`（不能登录，部署方建登录角色加入它），只有写提交需要的最小权限；成员资格经定义者函数 `rx_team.commit_writer()` 判定。环境变量用 `RX_TEAM_` 前缀（Supabase 不接受 `SUPABASE_` 开头的函数密钥）。

### 复核「working-tree 交换与重放路径评审顺延的项」

- **增量导出的按分支水位**：平台推送每次都调 `exportCommits({ afterCommitId })`，「何时必须处理」由 Admin 一家变成每个使用方。实测（PGlite 内存库、Node）：历史 100 / 300 / 1000 个提交时，导出最后 1 个提交分别用 63 / 175 / 744 毫秒，与整条导出相当，随历史线性增长。本故事在 `readCommitExportPage()` 里加了线性增量的快路：`afterCommitId` 在 HEAD 的第一父链上、中间没有合并提交时只读这一段，`commit-graph-merge.spec.ts` 钉住 1201 个提交的历史上导出最后 3 个只发 4 次读提交的查询（原来 2400 次）；中间有合并提交、或 `afterCommitId` 不在这条第一父链上时照旧走完整遍历，结果不变。同一测法下 1000 个提交时导出最后 1 个降到 289 毫秒；剩下的随历史线性增长的部分是导出之前的损坏守卫（FR-051，从 HEAD 逐层读完整条历史并核对单元），它要等上表第一行的「最后已验证 HEAD」水位（US-305 的规格变更，与按分支存的导出水位、`list-commits` 按分支派生一起做），仍顺延——到几千个提交、推送延迟又可感知时处理。
- **合并图上的 `listCommits({ limit })` 分页**：平台客户端读头不走 `listCommits()`（推送用 `exportCommits()` 的结果与回执，读远端头走只读投影），不触发；Admin 改用平台之后它的 `headOf()` 随之退役。仍顺延。

### 给 US-322 留下的接口

- **服务端写合并提交**：直接往 `rx_team.commits` / `rx_team.commit_changes` 写（`kind = 'merge'`、父两个及以上、单元是合并结果相对第一父的增量、`computeCommitExchangeRecordFingerprint()` 算指纹），再按预期头推进 `rx_team.refs`。表约束已收合并提交的形状；第一父有外键，非第一父由引擎核对。
- **下载已支持合并**：`rx_team_commit_page()` 把合并提交带进来的侧枝（已知提交及其祖先之外、第一父链之外）随合并提交同页下发、侧枝在前，只在第一父链上的提交处分页，真栈上以服务端写的合并提交验过。代价：本页要走的那段第一父链上有合并提交时，要展开已知提交的全部祖先（成本随历史增长）；US-322 若让主干变长，可以在合并时记下它带进来的侧枝（Admin 后来的 `merged_seq` 做法）再换掉这一段。
- **引擎与入口**：`uploadTeamCommits()` 的事务骨架（成员资格 → 锁引用 → 回执（锁住之后读）→ 预期头 → 写入 → 回执）与 `TeamCommitStore` / `TeamCommitDatabase` 接口可以照搬给数据 PR 的命令；命令入口目前只有一个路由，US-322 加路由时沿用同一个处理函数、验签与错误码。
- **锁顺序**：上传不显式锁团队行；US-322 的合并要与成员命令同一把锁裁决时，按「团队行 → 成员行 → 引用」排，上传可以保持不锁团队行——前提是团队行锁成 `FOR NO KEY UPDATE`，不挡上传写提交时外键取的 `KEY SHARE`（US-322 照此落地）。

### 已知边界与遗留风险

- 下载每页从头沿第一父链走到已知提交，首次载入一条很长的历史时总成本随长度平方增长（1 万个提交、每页 100 个约 50 万次索引查找）；按主干序号取页（Admin 的 `mainline_seq`）在需要时再做。
- 上传之后不在团队频道发通知（见上文「锁」），其他设备要自己拉取或由应用的服务端经 `teamEventStatement()` 发。
- 演示应用 `dev-rx-supabase` 没有接提交交换：提交与引用按团队 × 应用分区（`rx_team`），演示的成员按租户分区、没有应用这一层；全栈 e2e 不涉及本故事。
- **后续（ADMIN-US-290 阶段 E2 的平台后续 P-E1，Admin [D-49](../../../rx-admin-template/requirements/decisions.md#d-49阶段-e2-与-f-的做法按推荐写成待产品负责人确认) 第 1 项，待确认；纯增量）**：`TeamCommitClient.upload()` 的请求可带交给服务端扩展的 `meta`（JSON 对象，至多 16 KiB），计入请求指纹，同一操作 ID 重试时要带同一个；不带时请求体与之前逐字节相同。成功时的 `receipt` 类型是 `TeamWithExtension<TeamCommitReceipt>`：装了扩展的命令入口交回的 `extension` 原样在上面，重发拿到的原回执同样带着；不装扩展的入口收到 `meta` 照旧以 `invalid`（`field: meta`）拒绝（[US-334](US-334-team-server-extension-seam.md) AC#5）。`TeamCommitSync` 与三端绑定不变。用例：`commits.spec.ts`「TeamCommitClient.upload 的 meta」三例（不带即逐字节相同；带了的交到钩子、重发是原回执、换了 `meta` 回 `idempotency`；没装扩展的入口拒绝）。

## 实现文件

- `packages/rx-plugin-team/src/commit-protocol.ts` — 分区、引用名、上传请求与回执、错误码与上限（客户端与服务端共用）
- `packages/rx-plugin-team/src/commits.ts`、`src/commit-sync.ts`、`src/plugin.ts` — 客户端、工作树交换与插件的 `commitSync()`
- `packages/rx-plugin-team/src/server/` — 领域引擎 `commit-engine.ts`、存储接口 `commit-store.ts`、PostgreSQL 存储 `pg-commit-store.ts`、命令入口 `commit-handler.ts`、Node 适配 `node-listener.ts`；`src/server.ts` 交出它们
- `packages/rx-plugin-team/sql/06-commits.sql` — 参考 SQL
- `packages/rx-plugin-team/scripts/stack.mjs`、`scripts/edge-globals.mjs`、`src/__tests__/stack/` — 真栈验收（两个入口的部署夹具在 `entries/`）
- `packages/rx-plugin-team-{angular,react,vue}/src/use-team-commit-sync.ts` — 三端绑定
- `packages/rx-plugin-working-tree/src/commit/commit-exchange.ts` — 线性增量导出的快路
- `packages/rx-plugin-team/README.md`、`website/docs/plugins/rx-plugin-working-tree/README.md`、`website/docs/adapters/supabase.md`（及英文版）— 文档

## References

- [epic-014 提交图远端交换与草稿回写](../../epics/epic-014-commit-graph-remote-exchange.md)
- [US-319 导入远端提交](US-319-remote-commit-import.md)
- [Admin 协作契约 C02、C03](../../../rx-admin-template/requirements/collaboration-contract.md)
- [ADMIN-US-218 差量提交与有界命令成本](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-218-delta-commits-bounded-cost.md)
