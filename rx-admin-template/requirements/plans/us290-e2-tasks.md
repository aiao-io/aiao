# ADMIN-US-290 阶段 E2 与 F：构建计划

对应 [ADMIN-US-290](../stories/collaboration/ADMIN-US-290-collaboration-on-platform-team.md) 的 AC#14～AC#16。方向见 [D-42](../decisions.md#d-42协作服务端迁到平台的做法)；平台后续、视图口径与全栈用例的传输层改动按推荐写在 [D-49](../decisions.md#d-49阶段-e2-与-f-的做法按推荐写成待产品负责人确认)，待产品负责人确认。现在的状态以故事为准。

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
- **锁的先后**：团队 → 成员 → 变更请求 → 引用 → `pull_meta` → Admin 其余行 → `admin_workspace_versions`。
- **登记 schema** 的 `deploySchema` 挪到 `server/schema-deploy.ts`。

## 客户端

- **翻译层** `src/team-commands/`：Admin 命令 → 平台请求、平台回执 → Admin 结果、平台错误 → Admin 错误。浏览器、用例、演练与基准共用，不依赖 `server/`。
- **传输** `client/team-transport.ts`：沿用现有重试（4 次、`Retry-After`、60 秒、`no-store`），每次发同样的字节，区分没有回应、暂时不可用与结果不确定。
- **路由** `client/command-route.ts`：16 种 Admin 专属命令走原入口，13 种走平台；回执照同样的归属去查。
- **一键合并被检查拒绝**：平台对取值重复的每条改动过的记录都报，Admin 不报标识排在第一的、也不报取值本身不合格的，按合并之后的取值换过来，条数与原来相同；剩下的两处差异见 [D-52](../decisions.md#d-52一键合并因检查被拒时与命令入口的两处差异待产品负责人确认)，待产品负责人确认。
- **待确认请求**：存平台请求的路径与请求体；恢复联网只查回执、不重发（C13），用户点重试时发原样字节。
- **下载**：`TeamCommitClient.download()`，起点是主干的本机镜像头或分支账本里已确认的头；`ancestry` 走现有的「本机副本不可用 → 重建」。

## 删除

`server/lifted-commands.ts`、`governance.ts`、`approval-retention.ts`、`merge-inputs.ts` 与 `lifted-entry.integration.spec.ts`；`tasks.ts`、`schemas.ts`、`engine.ts`、`scope.ts`、`content.ts`、`repository.ts` 里上移的部分；`input.ts` 只剩 16 种；迁移里的 `admin_shared`、`shared_records` 与 `admin_commit_exchange()` 连同授权与触发器。金样改名留下，仍是等价的判据。`pg-store.ts` 留下。

## 全栈用例文件（D-49 第 3 项）

支持层新建 `e2e/support/commands.ts`，同时认旧入口与平台路由；用例文件只换成它的助手。

- **请求与路由：** `e2e/collaboration.spec.ts`；`e2e/shell/` 的 `push`、`needs-attention`、`multi-tab`、`offline-start`、`offline-browse`、`my-changes`、`leave-workbench`、`submit`、`approve-merge`、`merge-to-main`、`merge-landing`、`pull-landing`、`first-use`、`first-load`、`carry-branch`、`sync-group`、`branch-menu`、`branch-update`、`team-branches`、`branches`、`space-routes`、`space-entities`、`working-branch`、`protection`、`local-decommission`、`local-copy-detect`、`local-copy-reload`、`workbench-rebuild`、`permission-change`、`space-session`、`mixed-write-gateway`。
- **被删对象的直读换成平台读取：** `collaboration`、`workbench-rebuild`、`permission-change`、`pull-access`、`search-dashboard`、`mixed-write-gateway`、`catalog`。
- **不在 CI 分片里的：** `e2e/deployed-rls.spec.ts`、`e2e/projection-guard.spec.ts`、`e2e/validation/page/v10.ts`。

## 切片

| 切片  | 内容                                                                     | 推送 |
| ----- | ------------------------------------------------------------------------ | ---- |
| E2-0  | D-49、故事更正、本计划                                                   |      |
| E2-1  | 平台后续 P-E1～P-E5                                                      |      |
| E2-2  | 翻译层与传输，不接线                                                     | 1    |
| E2-3  | 扩展自足、`adminTeamDatabase`；金样经进程内的组合入口重放                |      |
| E2-4  | 挂上组合入口，客户端不变                                                 | 2    |
| E2-5  | 全栈支持层与用例的传输层改动，在旧客户端上证明等价                       | 3    |
| E2-6  | 旧入口的 13 种命令临时转给平台路由，三端分片证明服务端等价；回执改查平台 | 4    |
| E2-7a | 客户端上传改走平台                                                       | 5    |
| E2-7b | 变更请求与主干保护改走平台                                               |      |
| E2-8  | 下载改走平台                                                             | 6    |
| E2-9  | 内存驾驶换成平台 `./testing` 的内存库（与上面并行）                      |      |
| E2-10 | 删临时转发、上移的入口与 SQL 对象，演练与基准改走平台                    | 7    |
| E2-11 | 按 C24 复测（D-46），AC#14 核对                                          |      |
| F-1   | 预演栈从零重建，全部演练                                                 |      |
| F-2   | 文档、契约、路线图、`rg`                                                 | 8    |
| F-3   | PR #12 全绿、可合并；由产品负责人合入                                    |      |

## 阶段 F 的 rg

```bash
rg -n -g '!**/node_modules/**' -g '!**/dist/**' \
  -e 'lifted-commands|lifted-entry|liftedCommand|LiftedCommand|isLifted|gatherLifted|governance\.ts|governancePlan|governanceCommand|approval-retention|merge-inputs|team-relay|admin_commit_exchange|\bshared_records\b|\badmin_shared\b' \
  rx-admin-template/packages/collaboration/{src,e2e,scripts,bench,tests,public} \
  rx-admin-template/{supabase,deploy/scripts,apps,scripts} \
  rx-admin-template/deploy/README.md rx-admin-template/packages/collaboration/README.md \
  .github/workflows packages/rx-plugin-team
```

只允许命中白名单：安装起点判定与它的用例里的旧表标记，以及「对象已不存在」的断言。
