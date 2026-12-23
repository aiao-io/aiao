# ADMIN-US-290 阶段 E2 与 F：构建计划

对应 [ADMIN-US-290](../stories/collaboration/ADMIN-US-290-collaboration-on-platform-team.md) 的 AC#14～AC#16。方向见 [D-42](../decisions.md#d-42协作服务端迁到平台的做法)；平台后续、视图口径与全栈用例的传输层改动按推荐写在 [D-49](../decisions.md#d-49阶段-e2-与-f-的做法)，2026-12-23 产品负责人已确认。现在的状态以故事为准。

原则：每个推送上去的提交 CI 都要绿；用户看到的行为不倒退；全栈断言行与用例标题不改（[D-50](../decisions.md#d-50四个全栈用例断言语句里的旧下载函数名) 批准的四处与 [D-51](../decisions.md#d-51两个用例文件里的旧视图名-shared_records) 批准的一处、[D-53](../decisions.md#d-53projection-guardspects-里两条过时的断言) 批准的两处除外）；搬代码、不重写。

路径缩写：`C/` 是 `rx-admin-template/packages/collaboration/`，`P/` 是 `packages/rx-plugin-team/`。

## 平台后续（P/）

只增不收紧，先红后绿，一项一个提交，同时跑 Admin 的阶段 C 金样。

| 编号 | 做什么                                                                                                                                                                                                                               |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| P-E1 | `TeamCommitUploadRequest.meta?`；上传回执的类型带扩展输出（`TeamWithExtension`）。没有 `meta` 时请求体与现在逐字节相同                                                                                                               |
| P-E2 | `TeamPullCommandOptions.meta?`，全部变更请求与工作台命令的解析都收 `meta`、并入指纹；只读钩子 `beforePullCommand`：平台取完锁、查过回执之后，任何核对与写入之前调一次，重放时不调                                                    |
| P-E3 | `TeamHookReads.readCandidateDelta()`：读同一事务里刚生成的预览的增量                                                                                                                                                                 |
| P-E4 | 装了扩展时，上传先调 `beforeUpload`，再核对「来源分支已合并」；没装时顺序不变                                                                                                                                                        |
| P-E5 | `POST pulls/:pullId/transition`：`to` 为 `review`、`draft`、`closed`，一个事务里重开、改标题与描述、改草稿标记、生成预览；目标等于现状时不写平台行、照样留回执。客户端 `TeamPullClient.transition()`、`TeamPullSession.transition()` |
| P-E6 | 暂缓：上传时锁来源分支的全部变更请求。遗留：上传与变更请求命令并发时，后者可能答 `stale`                                                                                                                                             |

## 服务端

- **组合入口** `server/composite-handler.ts`：去掉部署前缀与 `/collaboration-api`，`/teams` 与 `/teams/…` 交给平台的 `teamCommitHandler`，其余交给 Admin 的命令入口；每个响应带 `Server-Timing`，跨源时露出 `Retry-After, Server-Timing`。Node 与 Edge 共用 `runtime.ts`。
- **事务** `server/team-database.ts`：一次往返开事务并设 30 秒 / 10 秒 / 15 秒的超时，`pgTeamBoundDatabase` 在里面跑；序列化失败、死锁与商品标识冲突至多重试 4 次。
- **验签**：把 `createSupabaseJwtVerifier` 直接交给平台，坏令牌答 401。
- **扩展自足**：`beforePullCommand` 承接 Admin 的守卫（`team-guards.ts`）、修订号与 `meta.admin` 的核对；`afterCommand` 写附表、通知、审计与版本行并广播（`team-finish.ts`、`settle.ts`），输出 `{admin, fingerprint}`；覆盖标注与重新打开的讨论在钩子里算（`team-history.ts`）。
- **`meta.admin` 必带**：没有它、或类型与平台命令对不上，拒绝；平台的 `edit`、`draft`、`close`、`reopen`、`retarget` 经 HTTP 一律拒绝，Admin 的客户端不发它们。
- **锁的先后**：团队 → 成员 → 变更请求 → 引用 → `pull_meta` → Admin 其余行 → `admin_workspace_versions`。新建变更请求的三种命令（`pr`、`submit`、`merge_branch`）在平台那一步与写 `pull_meta` 之间另共享锁来源分支的引用，分支头在写 `pull_meta` 的同一条语句里核对。
- **语句条数**（C24）：守卫用一条语句读好这条命令要的 Admin 状态（`server/pg-snapshot.ts`），规则与附表从守卫读过的里取（`server/team-hook-facts.ts`），收尾要写的行合成一条语句（`server/pg-finish-writes.ts`）；Admin 自己的命令也一条语句读好工作台；每种命令的上限写在 `server/team-storage.integration.spec.ts`。
- **登记 schema** 的 `deploySchema` 挪到 `server/schema-deploy.ts`。

## 客户端

- **翻译层** `src/team-commands/`：Admin 命令 → 平台请求、平台回执 → Admin 结果、平台错误 → Admin 错误。浏览器、用例、演练与基准共用，不依赖 `server/`。
- **传输** `client/team-transport.ts`：沿用现有重试（4 次、`Retry-After`、60 秒、`no-store`），每次发同样的字节，区分没有回应、暂时不可用与结果不确定。
- **路由** `client/command-route.ts`：16 种 Admin 专属命令走原入口，13 种走平台；回执照同样的归属去查。
- **一键合并被检查拒绝**：平台对取值重复的每条改动过的记录都报，Admin 不报标识排在第一的、也不报取值本身不合格的，按合并之后的取值换过来，条数与原来相同；剩下的两处差异见 [D-52](../decisions.md#d-52一键合并因检查被拒时与命令入口的两处差异)，2026-12-23 产品负责人已确认。
- **待确认请求**：存平台请求的路径与请求体；恢复联网只查回执、不重发（C13），用户点重试时发原样字节。
- **下载**：`TeamCommitClient.download()`，起点是主干的本机镜像头或分支账本里已确认的头；`ancestry` 走现有的「本机副本不可用 → 重建」。

## 删除

`server/lifted-commands.ts`、`governance.ts`、`approval-retention.ts`、`merge-inputs.ts` 与 `lifted-entry.integration.spec.ts`；`tasks.ts`、`schemas.ts`、`engine.ts`、`scope.ts`、`content.ts`、`repository.ts` 里上移的部分；命令入口（`input.ts` 的 `parseCommand()`）只认 16 种，13 种的字段规则留给守卫；迁移里的 `admin_shared`、`shared_records` 与 `admin_commit_exchange()` 连同授权与触发器。金样改名留下，仍是等价的判据。`pg-store.ts` 留下。

## 全栈用例文件（D-49 第 3 项）

支持层新建 `e2e/support/commands.ts`，同时认 Admin 的命令入口与平台路由；用例文件只换成它的助手。自己发命令、不开页面的用例经 `e2e/support/team-commands.ts` 的 `teamCall()` 发走平台的 13 种。

- **请求与路由：** `e2e/collaboration.spec.ts`；`e2e/shell/` 的 `push`、`needs-attention`、`multi-tab`、`offline-start`、`offline-browse`、`my-changes`、`leave-workbench`、`submit`、`approve-merge`、`merge-to-main`、`merge-landing`、`pull-landing`、`first-use`、`first-load`、`carry-branch`、`sync-group`、`branch-menu`、`branch-update`、`team-branches`、`branches`、`space-routes`、`space-entities`、`working-branch`、`protection`、`local-decommission`、`local-copy-detect`、`local-copy-reload`、`workbench-rebuild`、`permission-change`、`space-session`、`mixed-write-gateway`。
- **被删对象的直读换成平台读取：** `collaboration`、`workbench-rebuild`、`permission-change`、`pull-access`、`search-dashboard`、`mixed-write-gateway`、`catalog`。
- **不在 CI 分片里的：** `e2e/deployed-rls.spec.ts`、`e2e/projection-guard.spec.ts`、`e2e/validation/page/v10.ts`。

## 切片

「现状」一栏按 `f862e86d`（2026-12-22）的 git 历史写，只列代码合到了哪里；CI 运行与验收证据在故事里登记。

| 切片  | 内容                                                                 | 推送 | 现状                                                                                                                                                                                                                        |
| ----- | -------------------------------------------------------------------- | ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| E2-0  | D-49、故事更正、本计划                                               |      | 已合入（`09981db0`）；D-49 第 1～3 项 2026-12-23 已确认                                                                                                                                                                     |
| E2-1  | 平台后续 P-E1～P-E5                                                  |      | 已合入（`41750988`、`73142c78`、`f4eb809e`、`65fe77a1`、`4050abbf`）；根故事的后续说明在 `8811e722`                                                                                                                         |
| E2-2  | 翻译层与传输，不接线                                                 | 1    | 已合入（`389a26e6`、`759e1888`、`21e1bdcf`、`7dc1274d`、`b0a8a835`、`08a075c0`、`cf9d6f2b`，之后按评审与等价比对修正）                                                                                                      |
| E2-3  | 扩展自足、`adminTeamDatabase`；金样经组合入口重放                    |      | 已合入（`4af5cf80`、`e4689bc8`、`54dfc2e1`、`62519d05`、`5731c822`；金样重放 `992a9225`，并发 `f41695f3`）。并发里找出的四处缺陷各有一条复现用例（`430ed79e`），都已修好（`f41db71a` 三处，`f3e76ca4` 一处）                |
| E2-4  | 挂上组合入口，客户端不变                                             | 2    | 已合入（`f6f31509`、`b30365c0`）                                                                                                                                                                                            |
| E2-5  | 全栈支持层与用例的传输层改动                                         | 3    | 已合入（`2a99ed9e`、`93674890`；自己发命令的用例之后由支持层翻译，`070593c6`、`ec2877fe`、`0e8eb34f`）                                                                                                                      |
| E2-6  | 登记 schema 挪出上移的入口，回执改查平台；**临时转发没有做**（见下） | 4    | 已合入（`17864e56`；回执随 E2-7a 改查平台）                                                                                                                                                                                 |
| E2-7a | 客户端上传改走平台                                                   | 5    | 已合入（`56fe7127`、`a63b7164`，与 E2-7b 同一次切换）                                                                                                                                                                       |
| E2-7b | 变更请求与主干保护改走平台                                           |      | 已合入（`a63b7164`、`4e513e0f`、`5ed3b6a2`）                                                                                                                                                                                |
| E2-8  | 下载改走平台                                                         | 6    | 已合入（`a44f207b`、`77044bb2`、`6b478920`）                                                                                                                                                                                |
| E2-9  | 内存驾驶换成平台 `./testing` 的内存库（与上面并行）                  |      | 已合入（整套服务端 `AdminTestStack` 在 `35f7195e`，最后一批用例在 `bccac66e`）                                                                                                                                              |
| E2-10 | 删上移的入口与 SQL 对象，演练与基准改走平台（没有临时转发要删）      | 7    | 已合入（三个 SQL 对象 `d21aa4c5`，基准、演练与脚本 `ae05511f`、`15e4d678`；上移的模块与命令入口的 13 种 `61174a2e`；基准里与阶段 C 的包装交替着量的开关 `e858269c`）                                                        |
| E2-11 | 按 C24 复测（D-46），AC#14 核对                                      |      | 语句条数的改动已合入（`ebce74df`～`afc55ecb`、`e68fa12c`、`680bcb31`），大批改动的在 `c62c1ed3`～`581734b2`，量法在 `8f8329c3`、`4de36fd4`；在 `fd269aca` 上复测，五种命令都在预算之内，见[运行记录](us290-verification.md) |
| F-1   | 预演栈从零重建，全部演练                                             |      | 2026-12-22 重建完成，代码在 `fd269aca`，运行 [51058689009](https://github.com/aiao-io/aiao/actions/runs/51058689009)，发布 A `r20261222-123859-fd269ac`、B `r20261222-130505-fd269ac`                                       |
| F-2   | 文档、契约、路线图、`rg`                                             | 8    | 已合入（说明现状的一组在 `eeb9ca5c`～`6d809c0f`，与代码合到一起之后的更正在 `5d331405`、`222b4190`、`1cf9ac60`、`08039495`、`c61c99ed`、`f862e86d`；状态与证据在 `7ce85370` 与它之后的文档提交）                            |
| F-3   | PR #12 全绿、可合并；由产品负责人合入                                |      | 已由产品负责人合入（`79610fc6`），「PR」工作流全部通过；推送之前的临时检查见[运行记录](us290-verification.md)                                                                                                               |

### 临时转发没有做，等价怎么证明

E2-6 原计划让旧入口收到 13 种命令时翻译一遍、转给平台的路由，好在旧客户端上先跑一轮全栈用例。这段代码没有写，等价以下面两样都通过为准，运行编号与结果登记在[故事](../stories/collaboration/ADMIN-US-290-collaboration-on-platform-team.md)的验收证据里，登记之前不算已经证明：

- **金样经组合入口重放**：`server/team-commands.integration.spec.ts` 在 PostgreSQL 上重放阶段 C 录下的全部场景（28 个、214 步），命令由客户端真正用的 `CommandRoute` 翻译、经 `compositeHandler` 发到平台的路由，结果、错误与各投影同金样逐项比对，有意的差异逐条写明原因。金样之外单独核对的几条约定（推送被拒时一条 INSERT 都不发、两边回执的保留期边界相同等）在 `server/team-entry.integration.spec.ts`，它不读金样，不算这一样证据。
- **全栈用例**：客户端切到平台之后，三端的全部分片（含 `-en`）都要通过，断言行与用例标题不改（D-49 第 3 项、D-50、D-51、D-53 列出的除外）。

结论：删旧的执行路径之前，两样在同一个提交 `f3e76ca4` 上都通过，等价按上面的判据已经证明。CI 运行 [51015214982](https://github.com/aiao-io/aiao/actions/runs/51015214982)（2026-12-22，里面还没有删除的提交 `61174a2e`）里，金样重放通过（那时用例还放在 `team-entry.integration.spec.ts`），三端各 5 片、`-en` 各 3 片、storefront、fullflow 与三端比对全部通过。删除之后的 `08039495` 上金样重放与 React 的全部分片又通过一次（运行 [51039177936](https://github.com/aiao-io/aiao/actions/runs/51039177936)）。最终代码上，金样重放（运行 [51069080186](https://github.com/aiao-io/aiao/actions/runs/51069080186)）与三端全部分片（运行 [51058691820](https://github.com/aiao-io/aiao/actions/runs/51058691820)）都通过，登记在故事与[运行记录](us290-verification.md)里。

旧入口的 13 种命令因此到 E2-10 才停下：在那之前仍能由 `lifted-commands.ts` 执行，浏览器、脚本与用例的支持层都不再发给它；E2-10 直接删掉它，没有转发要拆。

## 阶段 F 的 rg

```bash
rg -n -g '!**/node_modules/**' -g '!**/dist/**' \
  -e 'lifted-commands|lifted-entry|liftedCommand|LiftedCommand|isLifted|gatherLifted|governance\.ts|governancePlan|governanceCommand|approval-retention\.|merge-inputs|team-relay|admin_commit_exchange|\bshared_records\b|\badmin_shared\b' \
  rx-admin-template/packages/collaboration/{src,e2e,scripts,bench,tests,public} \
  rx-admin-template/{supabase,deploy/scripts,apps,scripts} \
  rx-admin-template/deploy/README.md rx-admin-template/packages/collaboration/README.md \
  .github/workflows packages/rx-plugin-team
```

只允许命中白名单：安装起点判定与它的用例里的旧表标记、「对象已不存在」的断言与写明它们已删的注释、用例标题，以及金样（`team-commands.golden.json`）里 `shared_records` 这个标签与录下它的 `command-golden.testing.ts`——录下的内容不改。
