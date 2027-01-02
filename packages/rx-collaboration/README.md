# 产品协作包

`@aiao/rx-collaboration` 是多人协作的完整实现：分支、版本、变更请求、审核、合并、推送与拉取，加上成员与权限、通知、讨论和审计。它包含浏览器里的协作界面（原生 DOM，不绑定框架）、本机库、命令服务（Node 或 Supabase Edge Function）和数据库的安装与核对。

- **可以单独用。** 运行时只依赖 `@aiao/*` 平台包、`@ui-sdk/*`、`@supabase/supabase-js`、`pg` 与 `rxjs`，不依赖 `@aiao/rx-admin`，也不依赖 Admin Template 的应用。现在的使用方是 [Admin Template](https://github.com/aiao-io/aiao/blob/1196d0fb/rx-admin-template/README.md) 的三端与用户端，以及 Aiao Media。
- **私有，不发布到 npm。** 它是 `packages/` 里唯一的私有包（`private: true`），别的仓库以文件安装，见「装进别的仓库」；原因见[治理办法](../../requirements/application-governance.md)。
- **数据库等处仍叫 `admin-collaboration`。** 包在 2026-12-24 之前叫 `@rx-admin-template/collaboration`，在 `rx-admin-template/packages/collaboration/`。改的只有包名、Nx 项目名和目录。数据库模式 `admin_private`、角色 `admin_collaboration`、边缘函数 `admin-collaboration`、浏览器里 `admin-collaboration-*` 的锁名与存储名、路径 `/collaboration-api`、命令 `rx-admin-collaboration` 都没有改：已有的数据、线上部署和安装它的仓库按这些名字找东西，改了就要迁移。迁移 SQL 里的生成说明也保留旧路径，因为部署的发布清单按文件名和 sha256 登记每份迁移，改了内容就会被当成另一份。
- **安装用的 SQL 与要部署的函数在包里。** `supabase/` 放着全部迁移、两份安装基线（独占一个库的、宿主模式的）和边缘函数的部署目录，打包时一起放进 tgz，函数在打包时从源码现打。每份迁移能不能回滚、怎样回滚、出错怎样向前修，登记在 `supabase/migrations.json`，也在 tgz 里。这个目录 2026-12-24 之前在 `rx-admin-template/supabase/`；文件名、内容和顺序都没有变。安装没有账本，每次把全部幂等的迁移从头执行一遍。
- **这里没有商城。** 商品目录、订单与购物车的迁移，连同它们的安装基线、回滚说明与全栈夹具，都在管理台模板的 `packages/shop-server/shop/`，是一个[应用目录](#带上应用自己的迁移)：安装与核对时显式给出它才有商城，不给就只装协作包。用它们的用例在 `packages/shop-server/`。包里任何一个文件写到商城的表、实体或对外的函数，本包的 `test` 就失败；它的内部函数与以后新加的表，由商城服务的 `test` 从自己的迁移里读出来，到整个包里找。只有从旧版升级的说明例外。
- **全栈浏览器用例不在这里。** 三端应用的在 [`rx-admin-template/apps/fullstack-e2e/`](https://github.com/aiao-io/aiao/tree/1196d0fb/rx-admin-template/apps/fullstack-e2e/)；本包自己的一组（不带框架的测试页，只跑中文）与技术验证在 [`apps/rx-collaboration-e2e/`](../../apps/rx-collaboration-e2e/)。本包的 `tests/`、`bench/` 与 `src/` 里的单测、集成用例测的是包自己。

下面写它在 Admin Template 里怎样运行。一个部署一个共享工作台（D-25）：React、Angular、Vue 在站点根下的工作台路由（实体页、`/pulls` 与 `/pull/:id`、`/my-changes`（含历史页签）、`/audit`、`/branches`、`/members`，清单在 `src/client/space-directory.ts`；通知在顶栏铃铛里，旧地址 `/notifications` 转到 `/pulls`，ADMIN-US-265）懒加载同一套分支、讨论与审核交互，旧地址 `/s`、`/s/:空间/<段>` 与 `/collaboration` 重定向到同名页面；本机工作台库已下线（ADMIN-US-267），「此设备上的数据」入口在账号菜单（ADMIN-US-234）。

## 编号说明

源码注释、迁移、用例与本文引用的编号，多数来自 Admin Template 的需求目录。模板要搬到自己的仓库，原来的需求作为历史随它走，代码里的编号不改。下面的链接固定在搬走之前的 `1196d0fb`，模板搬走之后照样打得开。

| 编号                         | 指什么                                                                                                                 | 到哪里查                                                                                                                                                                                                                                                                     |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `C01`～`C14`                 | 协作契约：状态、并发、权限、推送与拉取的规则                                                                           | [docs/contract.md](docs/contract.md)（不随 tgz 交付），协作包的规则以它为准。旧的说法、每条归哪条故事，以及 C14 里凡是讲商品、订单、购物车与用户端的条文，在[原契约](https://github.com/aiao-io/aiao/blob/1196d0fb/rx-admin-template/requirements/collaboration-contract.md) |
| `ADMIN-US-*`                 | Admin Template 的用户故事。`AC#3` 是那条故事「验收标准」表的第 3 行，「步骤三」「阶段 E2」是那条故事自己分的步骤与阶段 | [状态总览](https://github.com/aiao-io/aiao/blob/1196d0fb/rx-admin-template/requirements/status-overview.md)列出故事，点标题打开；撤回与归档的 7 条在[归档目录](https://github.com/aiao-io/aiao/tree/1196d0fb/rx-admin-template/requirements/archive/collaboration/)          |
| `ADMIN-EPIC-*`               | 一组相关的故事                                                                                                         | [epics 目录](https://github.com/aiao-io/aiao/tree/1196d0fb/rx-admin-template/requirements/epics/)                                                                                                                                                                            |
| `D-*`                        | 产品决策                                                                                                               | [decisions.md](https://github.com/aiao-io/aiao/blob/1196d0fb/rx-admin-template/requirements/decisions.md)，每条一节，标题以编号开头                                                                                                                                          |
| `V1`～`V10`                  | ADMIN-US-226 的技术验证项                                                                                              | [验证记录](https://github.com/aiao-io/aiao/blob/1196d0fb/rx-admin-template/requirements/plans/sync-workbench-validation-verification.md)                                                                                                                                     |
| `US-*`（没有 `ADMIN-` 前缀） | 平台的用户故事                                                                                                         | [平台的状态总览](../../requirements/status-overview.md)                                                                                                                                                                                                                      |

- 写成「C05 修订第 ① 项」的，在契约的那一节里按「修订第 ① 项」找。
- `D-45` 第 1 项、`D-54` 第 1 与第 2 项、`D-55`、`D-56` 是原契约写成之后定的，原契约没有跟着改；现行契约已经照它们写，在 C03、C05、C09、C12 与 C14。
- C14「授权与分区」还有三处与原契约不同：`rx_caller_buckets()` 由谁覆盖、产品迁移的先后、哪些表进分区日志由谁登记。它们出自 [US-344](../../requirements/stories/collaboration/US-344-application-migrations-in-collaboration-install.md)：商城单独成了应用目录，协作包只装自己。
- 写成「构建计划 C15」「判据 C24」的，以及同一处的 `X6`、`T13`、`S3`、`§6`，是 ADMIN-US-290（服务端迁到平台）的构建计划里的条目，与契约的 C01～C14 无关。阶段 E2 与 F 的计划是 [us290-e2-tasks.md](https://github.com/aiao-io/aiao/blob/1196d0fb/rx-admin-template/requirements/plans/us290-e2-tasks.md)；更早几个阶段的计划没有入库，做法与结论写在 [ADMIN-US-290](https://github.com/aiao-io/aiao/blob/1196d0fb/rx-admin-template/requirements/stories/collaboration/ADMIN-US-290-collaboration-on-platform-team.md) 的验收证据里。

协作包以后的故事用平台编号，归 [epic-019](../../requirements/epics/epic-019-collaboration-package-delivery.md)。

## 运行方式

浏览器直接使用 Supabase：经 supabase-js 登录、经 PostgREST 读 public 下的只读投影（RLS 按成员资格裁决）、经 Realtime 的私有频道收失效通知与在线状态。分支、变更请求、主干与讨论的写入只有一条路径：协作命令入口，它在本进程里校验 access token，在 PostgreSQL 事务里执行命令，并在同一事务里向私有频道广播失效通知；成员与邀请动作由浏览器直接调平台的 `rx_team_*` RPC（ADMIN-US-290 阶段 M）。

命令入口是一个 fetch 风格的处理函数（`server/composite-handler.ts`，装配在 `server/runtime.ts`），按路径分给两侧（ADMIN-US-290 阶段 E2）：

- `/teams` 之下是平台的命令入口（`@aiao/rx-plugin-team/server` 的 `teamCommitHandler()`），挂着 Admin 的常设扩展（`server/team-extension.ts`）与 Admin 的事务（`server/team-database.ts`）。推送、送审、变更请求的状态、合并预览、审核、合并、自动合并与主干保护都发到这里；
- 其余是 Admin 的命令入口（`server/handler.ts`）。它只收 16 种 Admin 专属命令：分支的登记、另存、接替、改名、归档、恢复、删除、移交与答复，讨论，订阅与通知。推送、变更请求与主干保护的命令发到这里，与不认识的命令一样以 `invalid`「操作不受支持」拒绝。

两侧共用连接池、令牌校验规则、来源白名单、请求体上限、配额设置与错误上报；特殊业务检查只影响合并预览，交给平台那一侧。同一份处理函数有两个部署入口（ADMIN-US-220）：

- **Supabase Edge Function**（`supabase/functions/admin-collaboration`，推荐）：只部署 Supabase 即可上线，不另外托管服务，步骤见下文「只部署 Supabase」；
- **Node 服务**（`server/main.ts`，`nx run rx-collaboration:serve-api`）：等价的部署选项，与 Edge Function 跑同一套命令契约测试。

两种入口都只以协作专用数据库角色 `admin_collaboration` 连库（迁移 `202611180001_service_role.sql`），不用超级用户、postgres 或 service role。前端把 `/collaboration-api/*` 交给命令入口：开发时三个应用已有代理，默认指向 `127.0.0.1:8088`（Node 服务），可用 `ADMIN_API_URL` 改指向别处，例如本机 Edge Function 的 `http://127.0.0.1:54329/admin-collaboration`；部署时由静态站点把 `/collaboration-api/*` 改写到命令入口（见「只部署 Supabase」第 6 步）。

命令入口的环境变量（只在命令入口里，前端产物不得出现这些名字与值；Edge Function 与 Node 服务读同样的设置，只有身份校验的三个变量名不同）：

| 变量（Node 服务 / Edge Function）          | 用途                                                                                                                                                                                                                          |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SUPABASE_URL`                             | 命令入口访问 Supabase 的地址（健康检查探测 Auth），也是下发给浏览器的地址。Edge Function 里由平台注入                                                                                                                         |
| `SUPABASE_ANON_KEY`                        | 公开 anon / publishable key；启动时拒绝 service role key。Edge Function 里由平台注入                                                                                                                                          |
| `ADMIN_PUBLIC_SUPABASE_URL`                | 可选：只有命令入口访问 Supabase 的地址与浏览器不同（自托管时函数经内部网络访问网关）才设置，作为下发给浏览器的地址                                                                                                            |
| `SUPABASE_JWKS_URL` / `ADMIN_JWKS_URL`     | 生产：非对称签名密钥的 JWKS 地址（`<SUPABASE_URL>/auth/v1/.well-known/jwks.json`），与下一项**恰好配置一个**                                                                                                                  |
| `SUPABASE_JWT_SECRET` / `ADMIN_JWT_SECRET` | 本机隔离栈：GoTrue 的 HS256 共享密钥，与上一项恰好配置一个；两项都缺或都给时入口启动即失败，运行中不在两种方式之间回退                                                                                                        |
| `SUPABASE_JWT_ISSUER` / `ADMIN_JWT_ISSUER` | 令牌的签发者（`iss`），必须完全一致。用 JWKS 时必填（托管 Supabase 为 `<SUPABASE_URL>/auth/v1`）；用共享密钥时可选，不配置即要求令牌不带 `iss`（本机隔离栈的 GoTrue 不签发 `iss`）                                            |
| `ADMIN_DATABASE_URL`                       | 协作专用数据库角色的连接，指向**同一个 Supabase 项目的 PostgreSQL**（广播写在它的 `realtime.messages`，读取投影也在这里）；用户名不是 `admin_collaboration`（经 Supavisor 时为 `admin_collaboration.<项目 ref>`）时启动即失败 |
| `ADMIN_ALLOWED_ORIGINS`                    | 允许的工作台来源，逗号分隔，含协议与端口                                                                                                                                                                                      |
| `ADMIN_API_PORT` / `ADMIN_API_HOST`        | 只用于 Node 服务：默认 `8088` / `127.0.0.1`                                                                                                                                                                                   |
| `ADMIN_RELEASE`                            | 可选：发布标识（不是密钥），出现在健康检查与错误报告里，发布流水线据此确认在线的是哪一次发布                                                                                                                                  |
| `ADMIN_ERROR_REPORT_URL`                   | 可选：错误收集器地址，未处理错误脱敏后另以 JSON POST 给它（控制台日志总是写）；地址可能带收集器自己的密钥，按服务端密钥对待                                                                                                   |

Edge Function 的三个身份校验变量用 `ADMIN_` 前缀：Supabase 不接受 `SUPABASE_` 开头的函数密钥（CLI 设置时直接跳过），平台还会自行注入这个前缀的变量；函数只读自己的三个变量，平台注入的 `SUPABASE_SERVICE_ROLE_KEY` 与 `SUPABASE_DB_URL`（以 postgres 角色连库）一概不读（`runtime.spec.ts` 以环境访问记录证明）。

邮箱登录需要在 Supabase 配置邮件发送服务，并将 passwordless 邮件模板配置为显示 `{{ .Token }}` 验证码。页面打开后先取公开配置（`GET /config`）建出认证客户端，取到之前「发送验证码」与「登录」不可用（`src/client/login-view.ts`）。允许创建认证账号不等于授予工作台成员关系；新用户必须接受匹配其已验证邮箱的邀请。邀请链接把工作台标识（`teamId` 与 `appId`）、邀请标识与一次性令牌放在 URL fragment（`#join=…`）里，浏览器不会把它发给服务器，也不会写进代理日志或 Referer；服务端只保存令牌摘要，审计详情不含受邀邮箱。工作台标识（`teamId`、`appId`）不能含冒号（私有频道名以冒号分隔，迁移与初始化都会拒绝）。

### 身份校验与运维须知

命令入口在本进程里验签（规则在 `server/identity.ts`，平台一侧用同一份规则，验签函数都来自 `@aiao/supabase-jwt`）：生产按 kid 从 JWKS 取 ES256 / RS256 公钥（缓存 10 分钟，到期重取，取不到时最多沿用到 20 分钟，再往后全部命令返回 503，所以运行中的服务要一直能访问 JWKS 地址；遇到未知 kid 至多每 30 秒重取一次，取失败按服务暂不可用返回 503），本机隔离栈用 HS256 共享密钥；JWKS 模式只接受非对称算法、共享密钥模式只接受 HS256。逐项校验签名、`iss`、`aud`（含 `authenticated`）、`exp`（与 `nbf`）、`sub` 非空，且 `role` 必须是 `authenticated`；任一项不合格都只回 401，不透露原因，界面显示「会话已失效，请重新登录」。命令请求都**不访问 Auth**。接受与拒绝邀请不经命令入口：它们是平台的 RPC（ADMIN-US-290 阶段 M），在数据库里按 `auth.users` 核对账号仍在、邮箱已验证并与邀请一致。成员关系与权限由每条命令在服务端事务里按成员表裁决。

运维须知三点：

1. **access token 有效期**：本机隔离栈为 3600 秒（`GOTRUE_JWT_EXP`），托管 Supabase 默认 3600 秒，可在 Auth 设置里缩短（建议 10～15 分钟）；浏览器在到期前自动刷新，刷新时 Realtime 按新令牌重新鉴权。
2. **账号删除后的残留窗口**：在 Auth 里删除账号不会让已签发的 access token 失效。它在过期前仍能通过本服务、PostgREST 与 Realtime 的本地验签，残留窗口最长等于 access token 有效期；缩短有效期即收窄窗口。需要立即切断时，先在工作台里撤销该成员（见下一条）。
3. **工作台级撤权即时生效**：撤权命令的事务完成后，下一条命令的成员校验、PostgREST 的每次读取（投影条件按成员行判定）立即拒绝；同一事务广播撤权事件，其他成员的页面立即把他移出在线列表，他自己的页面立即锁定；他若绕过页面继续监听频道，Realtime 在他下次刷新令牌或重连时按 RLS 重新鉴权并关闭频道，最迟到令牌过期为止，期间频道里只有修订号、类别与标识，没有业务内容。

安装、设置专用角色口令与初始化是部署期的一次性步骤，以迁移所有者（Supabase 的 postgres 角色）的连接 `ADMIN_OWNER_DATABASE_URL` 在可信环境里执行，命令入口拿不到这个连接。先按安装清单安装（ADMIN-US-281，`src/server/install.ts`）：判定库的起点，空库首次安装、已装好的库升级（平台的日志 SQL 是旧版的也一样）。平台的日志 SQL 同一个事务：首次安装是仓库根 `docker/sql` 的 01、02、04 与生产权限脚本，升级是增量脚本、02、04、重做日志与生产权限脚本。再逐个执行平台的 `rx_team` SQL（`@aiao/rx-plugin-team` 的 01～07，每个文件自带事务，不装平台默认的授权函数 08：`rx_caller_grants()` 由 Admin 独占，ADMIN-US-290 阶段 A），再按文件名顺序执行 `supabase/migrations/` 下的全部文件（每个文件幂等），最后安装集核对，有偏差时逐条列出并以非零退出。应用有自己的表时，用 `ADMIN_INSTALL_APPLICATION` 把它的迁移一起装上，见[带上应用自己的迁移](#带上应用自己的迁移)。Admin Template 就是这样的应用：给它用的库，安装与核对都要先设这个变量，值是商城目录 `rx-admin-template/packages/shop-server/shop` 的绝对路径。新库漏设时安装和核对照样通过，只是没有商品目录、订单与购物车的表。不要用 `supabase db push`：它只推产品迁移，绕过安装清单。起点判定、升级顺序与误跑系统表脚本之后的恢复见[部署手册](https://github.com/aiao-io/aiao/blob/1196d0fb/rx-admin-template/deploy/README.md#安装清单升级顺序与安装集核对admin-us-281)。链接里的手册写在商城单独成目录之前，没有提这个变量；照它安装、核对或恢复 Admin Template 的库时一样要设：

```bash
# 在仓库根执行。库不是给 Admin Template 用的，换成自己的应用目录；没有应用目录就不设
export ADMIN_INSTALL_APPLICATION="$PWD/rx-admin-template/packages/shop-server/shop"
NX_NO_CLOUD=true pnpm nx run rx-collaboration:install
# 只做安装集核对
NX_NO_CLOUD=true pnpm nx run rx-collaboration:verify-install
```

从旧版平台升级当成停机来安排：平台 SQL 的事务结束之前，`public` 里的表读和写都在等，Supabase 上登录、刷新令牌、上传文件也在等。小库一两秒，旧日志每一万条大约三四秒。有人一直占着表，等满一分钟就停下来，库里什么都没改：让那个会话结束，再跑一次。平台没落后的平常发布也会这样锁一两百毫秒。

升级时，日志照业务表重做一次。旧日志里有表里对不上的内容，或者有表没分区、又不是登录账号都能读，安装就停下来逐条列出，库里没有任何变化。看过之后，只在下一次运行里设这两个变量之一或都设：

- `ADMIN_INSTALL_CHANGE_LOG_FILL='public.items."giftNote",public.items.size'`：把旧日志里的值填回这几列，名字照报错里印的抄，逗号隔开。整段用单引号包，列名上的双引号才留得住；
- `ADMIN_INSTALL_CHANGE_LOG_CONFIRMED=on`：列出来的每一行都照数据库现在的样子就行。安装不替人确认：没有分区的日志，登录账号都读得到，确认之后那些表的每一行都会写进去。

迁移只建 NOLOGIN、无口令的专用角色；部署步骤设置它的口令并允许登录（口令取自 `ADMIN_SERVICE_PASSWORD`，只以 SCRAM-SHA-256 校验值发给数据库，明文不进 SQL 与数据库日志；也可以在 Supabase 的 SQL 编辑器里执行 `ALTER ROLE admin_collaboration WITH LOGIN PASSWORD '<口令>'`）：

```bash
NX_NO_CLOUD=true pnpm nx run rx-collaboration:service-role
```

然后执行一次初始化，额外提供 `ADMIN_INITIAL_USER_ID`、`ADMIN_TEAM_ID`、`ADMIN_APP_ID`、`ADMIN_TEAM_NAME`、`ADMIN_BOOTSTRAP_KEY`，以及 `ADMIN_SCHEMA_FILE`（数据模式清单文件，产品的清单是 `rx-admin-template/schema/collaboration-schema.json`，见下文「数据模式清单」）。可选的 `ADMIN_INITIAL_PROTECTION` 给出初始主干保护：`review`（需要审核，不给时的缺省：一个审核阶段、1 人、不指定审核人）或 `none`（无需审核，零个审批阶段）；多级审批没有规范形态，初始化之后由管理员在「主干保护」页配置（ADMIN-US-243）。初始档直接写成第一版策略（修订 1），不经 `policy` 命令，所以没有另一条主干保护变更的审计与通知。初始用户必须已在 Supabase 验证邮箱，初始化用 `ADMIN_OWNER_DATABASE_URL` 读 `auth.users` 核对，不要 service role key；初始化只创建空主干、管理员、初始主干保护和数据模式的第一个修订号，不导入样例数据。之后起命令入口（Node 服务如下，Edge Function 见「只部署 Supabase」）：

```bash
NX_NO_CLOUD=true pnpm nx run rx-collaboration:bootstrap
NX_NO_CLOUD=true pnpm nx run rx-collaboration:serve-api
```

初始化参数与稳定键一致时返回既有工作台，不重置主干保护、权限与数据模式（新的修订号由部署的 `schema-register` 登记，见「数据模式清单」）。浏览器没有初始化接口，也不得获得数据库连接或 service role key；命令入口的专用角色读不到初始化密钥，也不能新建工作台。

## 只部署 Supabase（Edge Function）

命令入口打包成 Supabase Edge Function，与 Node 服务共用同一个处理函数、领域引擎与仓储（ADMIN-US-220）。`src/server/edge.ts` 是 Deno 入口，`nx run rx-collaboration:build-edge` 用 esbuild 把它连同所需的 `@aiao/rx`、`@aiao/rx-plugin-team/server`（平台的命令入口与引擎）、`@aiao/rx-plugin-working-tree/exchange`（交换格式的纯函数，见「版本协议与存储」）、`@aiao/supabase-jwt`、`@aiao/error-reporting` 与 `pg` 打成自包含的 ESM 产物 `supabase/functions/admin-collaboration/dist/collaboration.js`（约 0.7 MB，构建时打印大小），平台包都按包的 `exports` 解析到各自的 dist（不读 tsconfig 的 paths），函数目录的 `index.ts` 只导入它。产物不进仓库：随时可由构建重现，部署与本地起函数的 Nx 目标都先依赖构建，避免仓库里留一份与源码不一致的生成物。

部署步骤（在仓库的 `packages/rx-collaboration/` 目录执行 Supabase CLI，在别的目录执行时加 `--workdir <仓库>/packages/rx-collaboration`：CLI 按当前目录下的 `supabase/functions/` 找函数，2026-12-24 之前要在 `rx-admin-template/` 执行；按这个顺序编排的发布流水线、失败即停、回滚与本地预演栈见 [部署与运维手册](https://github.com/aiao-io/aiao/blob/1196d0fb/rx-admin-template/deploy/README.md)，真实项目上的证据由 ADMIN-US-217 承接）：

1. **安装**：上文的 `rx-collaboration:install`（平台的日志 SQL、`rx_team` SQL、产品迁移与安装集核对）。给 Admin Template 用的库，这一步与单独的 `verify-install` 都要先设 `ADMIN_INSTALL_APPLICATION`，值是 `rx-admin-template/packages/shop-server/shop` 的绝对路径，商城的表才会装上。
2. **专用角色口令**：`ADMIN_OWNER_DATABASE_URL=… ADMIN_SERVICE_PASSWORD=<随机长口令> pnpm nx run rx-collaboration:service-role`。
3. **部署函数**：在本仓库里先 `pnpm nx run rx-collaboration:build-edge`，装的是 tgz 就不用构建，函数已经打好；然后 `supabase functions deploy admin-collaboration --no-verify-jwt --project-ref <ref>`，装的是 tgz 时加 `--workdir node_modules/@aiao/rx-collaboration`。不在网关校验 JWT：`GET /config` 不带令牌，命令入口自己按 JWKS 本地验签（比网关多校验 `role` 与 `aud`），预检请求也直接交给函数。
4. **函数密钥**：`supabase secrets set --project-ref <ref> ADMIN_DATABASE_URL='postgres://admin_collaboration.<ref>:<口令>@<Supavisor 主机>:6543/postgres' ADMIN_JWKS_URL=https://<ref>.supabase.co/auth/v1/.well-known/jwks.json ADMIN_JWT_ISSUER=https://<ref>.supabase.co/auth/v1 ADMIN_ALLOWED_ORIGINS=https://<工作台域名>`。`SUPABASE_URL` 与 `SUPABASE_ANON_KEY` 由平台注入，不用设置。
5. **初始化**：同上文 `rx-collaboration:bootstrap`。
6. **前端**：三端静态产物部署在任意静态站点，把 `/collaboration-api/*` 改写到 `https://<ref>.supabase.co/functions/v1/admin-collaboration/:splat`（例如 Netlify 的 `_redirects` 写 `/collaboration-api/* https://<ref>.supabase.co/functions/v1/admin-collaboration/:splat 200`）；不能改写的站点可在 `mountCollaboration` 的 `apiBase` 直接给函数地址（跨源调用，来源须在 `ADMIN_ALLOWED_ORIGINS` 里，函数会暴露 `Retry-After` 与 `Server-Timing` 头）。

**Supavisor 连接串**：用控制台 Connect → Transaction pooler 的地址（端口 6543），把用户名前缀 `postgres.` 换成 `admin_collaboration.`，即 `postgres://admin_collaboration.<项目 ref>:<口令>@aws-<n>-<区域>.pooler.supabase.com:6543/postgres`；口令里的特殊字符须百分号编码。不用平台注入的 `SUPABASE_DB_URL`：它以 postgres 角色连库，权限远超协作所需。transaction 模式下每个事务可能落在不同的服务端连接上，命令入口因此遵守这些约束（集成测试以 transaction 模式的 PgBouncer 验证）：

- 不用命名的预编译语句：`pg` 的参数化查询走无名语句，与 Parse/Bind/Execute 在同一事务里完成；
- 不用会话级设置与启动参数：连接参数里不带 `statement_timeout` 等（连接池会拒绝或丢弃它们），每个事务开头以 `SET LOCAL` 设语句超时 30 秒、等锁超时 10 秒、事务空闲超时 15 秒，随事务结束失效；
- 不用 LISTEN / NOTIFY、会话级咨询锁、临时表与跨事务游标：广播是事务里的一次插入（经定义者函数 `admin_private.broadcast()` 调平台的 `rx_team_broadcast()`，最终是 `realtime.send()`），并发靠行锁与比较交换；只有初始化用到事务级的 `pg_advisory_xact_lock`，事务结束即释放，且初始化以迁移所有者直连执行；
- 连接在借出期间被连接池断开（排队超时等）时，仓储接住连接上的 error 事件、把连接从池里销毁，返回可重试错误，不让进程或 worker 崩溃。

**专用角色的权限**（迁移 `202611180001_service_role.sql`，`service-role.integration.spec.ts` 验证）：只有命令事务用到的表与列权限——工作台行只读名称、初始化归属与配额覆盖值，读不到也改不了 `bootstrap_key`，不能新建或删除工作台；分支元数据、接替的比对、合并预览与审核的附表只读与追加，数据模式的附表只读；审计与逐记录变更日志只追加、不可读；每张 Admin 表上只对它生效的 RLS 策略；平台的 `rx_team` 各表经继承的 `rx_team_commands` 成员资格读写，权限与策略由 `rx_team` SQL 06、07 给出；广播只能经 `admin_private.broadcast()` 把 Admin 的失效通知（`changed`）经平台的 `rx_team_broadcast()` 发往 `rx:team:<团队>`（阶段 E1；专用角色经继承的 `rx_team_commands` 成员资格也能直接调 `rx_team_broadcast()`，载荷同样只能有修订号、类别与标识）。它不是超级用户，不能绕过 RLS，没有 auth、storage、vault、realtime 的权限，不能建表、改表、改 RLS 策略，也不能 `SET ROLE` 成别的角色。

**本机起函数**：`pnpm nx run rx-collaboration:serve-edge` 在 `supabase/edge-runtime:v1.74.0` 容器里加载函数目录，主服务（`scripts/edge-runtime/main`）按线上限额创建 worker（每个请求 CPU 软限 1 秒、硬限 2 秒，内存 256 MB），平台层的失败按线上的状态码回应（启动失败 503 `BOOT_ERROR`、资源上限 546 `WORKER_LIMIT`）。环境变量取自当前进程（同上表的 Edge Function 一栏），`EDGE_PORT`（默认 54329）与 `EDGE_NETWORK`（数据库在 docker 网络里时设置）只给脚本用。

**可重试错误**：冷启动失败、等锁或语句超时、连接池耗尽（取连接超过 5 秒、Supavisor / PgBouncer 排队超时、数据库连接数用尽）、连接中断与重试用尽的并发冲突，命令入口一律回 503、`Retry-After` 与稳定的错误码 `unavailable`（`details.reason` 为 `pool` / `timeout` / `connection` / `conflict`），事务已整体回滚。浏览器端两侧的传输（Admin 专属命令的 `client/api.ts` 与平台命令的 `client/team-transport.ts`）用同一份重发规则（`client/retry.ts`）：对 503、504 与 546 用同一个请求（同一个操作 ID）自动重发，最多 4 次，按 `Retry-After` 等待（没有时 0.5、1、2 秒，单次不超过 10 秒）；仍不可用时报 `unavailable` 并保留待确认的请求，之后按原操作 ID 重试，回执保证同一操作只执行一次。502 等其他失败只发一次，按「结果不确定」处理。平台一侧的 503 由 `server/team-database.ts` 归类，原因写法相同。

**资源余量**（AC#3，`nx run rx-collaboration:benchmark-edge`）：在 10000 条主干记录、1000 个版本的工作台上，经本机 Edge Function（线上限额）执行批量上传、生成合并预览与合并，每个请求由新建的 worker 处理，CPU 取该 worker 的 `cpu_time_used`（含冷启动、建连与 SCRAM 认证，约 44 ms，所以是单个请求的上界）。2026-11-18 两轮实测（第二轮每档 3 次）的最大值：

|             一个变更请求改动的记录数 |   上传 | 生成合并预览 |    合并 | 合并时的内存（关闭时） |
| -----------------------------------: | -----: | -----------: | ------: | ---------------------: |
|                                  100 |  51 ms |        74 ms |   76 ms |                  13 MB |
|                                 1000 |  80 ms |       145 ms |  297 ms |                  13 MB |
|                                 5000 | 161 ms |       383 ms |  650 ms |                  13 MB |
| 10000（全部主干记录，请求 1.44 MiB） | 453 ms |       859 ms | 1423 ms |                  48 MB |

上表在版本改成交换格式（ADMIN-US-221）之前测得。交换格式的单元多了 `unitId`、`transactionId` 与 `origin` 三列，同样改动全部 10000 条记录的上传请求从 1.44 MiB 涨到 2.26 MiB；请求上限因此由 2 MiB 放宽到 4 MiB，让「单个版本最多 10000 项变更」在资产这种体量的记录上先生效（当时整棵工作树总是形成一个版本，客户端不拆分）。交换格式下的复测（2026-11-18，[结果](https://github.com/aiao-io/aiao/blob/1196d0fb/rx-admin-template/requirements/plans/evidence/collaboration-edge-resource-exchange-2026-11-18.json)）：改动一万条的上传 2.26 MiB、CPU 318 ms，生成合并预览 572 ms，合并 1068 ms（2 秒硬限的 53%，余量 1.87 倍）；内存限额收紧到 64 MB 时一万条的合并不通过，与改造前相同。普通命令（建分支、建变更请求、改状态等）41～68 ms，带 100 个版本（单次上限）的上传 116 ms。最坏情形是一次合并改动全部 10000 条主干记录：CPU 最大 1423 ms，是 2 秒上限的 71%（余量 1.41 倍）；把限额收紧重跑，CPU 1.5 秒仍通过、1 秒不通过，内存 96 MB 仍通过、64 MB 不通过，即峰值内存在 64～96 MB 之间（余量至少 2.7 倍）。改动 5000 条以内的变更请求，CPU 不超过 650 ms（余量 3 倍以上）、内存 13 MB；改动 100 条（预算的度量口径）不超过 76 ms（余量 26 倍）。取舍：单个变更请求一次改动接近全部 10000 条记录时余量最薄；如果业务的特殊检查（`checks`）或更宽的记录让这类整库批改超出 2 秒，就改用 Node 入口部署（同一套代码与契约测试），或把整库批改拆成几个变更请求。协作服务端迁到平台之后（ADMIN-US-290 阶段 E2）同一档的复测，与迁移之前的比较，见 [ADMIN-US-262](https://github.com/aiao-io/aiao/blob/1196d0fb/rx-admin-template/requirements/stories/collaboration/ADMIN-US-262-one-step-submit-request-merge.md) 验收证据的「Edge 三档」。

## 装进别的仓库

协作包不发布到 npm。别的仓库以文件安装：

```bash
pnpm nx run rx-collaboration:pack
```

产物在 `dist/tarball/`，文件名带版本 `<平台版本>-file.h<内容摘要>`：内容不变重打得到同一个文件，内容一变就是新版本，以前打出的不删。使用方把它复制进自己的仓库（例如 `vendor/`）再引用，升级时换成新文件，不要用同名文件覆盖——锁文件记着文件的完整性：

```json
{ "dependencies": { "@aiao/rx-collaboration": "file:vendor/aiao-rx-collaboration-<版本>.tgz" } }
```

`@aiao/*`、`@supabase/supabase-js`、`rxjs`、`@visactor/vtable` 与 `@visactor/vtable-editors` 是 peer，由使用方安装，每个只能有一份；`@aiao/*` 要与打包时的平台版本相同。只有测试入口要的几个库是可选 peer，应用不用测试入口就不必装；其中第三方的几个不限版本，不会和应用自己装着的冲突，见[测试支持](#测试支持)。

**部署用的文件也在包里。** 部署脚本从 `./server` 的 `deploymentFiles()` 取它们的位置，照着复制，不用构建，也不用自己拼路径：

| 字段              | 位置                                      | 内容                                                              |
| ----------------- | ----------------------------------------- | ----------------------------------------------------------------- |
| `edgeFunction`    | `supabase/functions/admin-collaboration/` | 要部署的 Edge Function：入口 `index.ts` 与打好的 `dist/`          |
| `edgeMainService` | `scripts/edge-runtime/main/`              | 本机 `supabase/edge-runtime` 容器的主服务；托管的 Supabase 用不到 |
| `migrationNotes`  | `supabase/migrations.json`                | 每份迁移能不能回滚、出错怎样向前修                                |

函数里带着打包那一刻的平台代码。应用把 `@aiao/*` 换成别的版本，网页跟着变，函数不变；要换就换协作包的 tgz。两次发布之间打的包，函数里的平台代码可能比声明的版本新：打进去的平台包发布之后改过源码时，打包会列出是哪些，但不停下。

**打包时核对平台版本。** 文件包声明的 `@aiao/*` 版本取自 `packages/rx` 的版本号，`main` 在两次发布之间用的却是还没发布的平台源码。所以打包先拿发布标签 `v<平台版本>` 里的平台源码，对协作包做一次类型检查：用到了那个版本里没有的包、入口、导出、参数或字段就停下，逐条列出是哪个包、哪个导出、用在哪里。安装数据库用的 SQL（随包的平台 SQL，和从 `@aiao/rx-plugin-team` 读的 `rx_team` SQL）再逐份与标签里的比内容，改过或标签里没有的同样停下。

- 只读本地的 git 标签，不联网；标签不在本地也停下，先 `git fetch --tags`。
- 认得出类型上的差异，以及安装用的 SQL 改过或新增。认不出的有：类型没变而行为变了、经 `any` 或类型断言绕过的用法、样式的变化、`rx_team` SQL 少了一份或换了次序、npm 上的包与标签不一致。
- 正常做法是等平台发布新版本再打。确实要按没发布的平台打（本机联调、使用方的升级分支），加开关：

```bash
pnpm nx run rx-collaboration:pack --allow-unreleased
```

这样打出的版本是 `<平台版本>-unreleased.h<内容摘要>`，包里 `package.json` 的 `aiaoUnreleased` 记着缺哪些。列出的如果是 `@aiao/*` 的能力或 `rx_team` SQL，使用方必须同时装没发布的平台包，只装 npm 上的那个版本会在构建、装库或运行时失败；如果只是 `docker/sql/` 下的文件，它们已经随包带上，平台包照旧用 npm 上的版本，只是数据库会装上没发布的脚本（宿主模式升级旧库还要用到同一版的 `entityTablesSql()`，见[升级平台 SQL](#升级平台-sql)）。按 `-file.h` 认版本的检查（例如 aiao-media 的 `scripts/ci/rx-version.mjs`）会拒收它。平台发布之后重新打一份换上。没有缺的能力时，带不带开关打出的包相同。

**连平台包一起打。** 使用方要试没发布的平台时，在仓库根执行 `pnpm pack:platform --out=<目录>`：全部发布包与协作包一次打好，附一份 `manifest.json`，记着源码的 `commit`、平台版本与每个文件的 sha256。

**试装。** `pnpm nx run rx-collaboration:pack-consumer` 打一个包，和它要的平台包一起装进仓库外的两个空项目。装之前先核对：应用自己装着别的版本的 TypeScript、Playwright 与 happy-dom，也不和协作包冲突。一个当作应用，不装可选 peer：正式入口逐个载入，每个命令各起一次（起停一次性栈的那个按子命令各起一次），部署用的文件都在，再核对 Tailwind 生成的样式里没有测试文件的类名。另一个当作应用的测试，装上可选 peer，载入五个测试入口与用例清单。空项目里每个包只看得见自己声明的依赖，入口与命令用到却没声明的包在这里报错，只在类型声明里用到的也算。改到包的内容、它依赖的平台包或随包的平台 SQL 时，CI 会跑它。

| 入口              | 内容                                                                                                                                                                                                                                                                                                                              |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.`               | 协作界面 `mountCollaboration()`、工作台与分支等客户端能力                                                                                                                                                                                                                                                                         |
| `./auth`          | 首屏用的轻量入口：会话、登录页、账号菜单、路由清单、功能权限表、角色预设、子路径                                                                                                                                                                                                                                                  |
| `./offline-shell` | 离线外壳的注册；脚本是包里的 `public/collaboration-sw.js`，由使用方复制到站点根                                                                                                                                                                                                                                                   |
| `./messages`      | 界面词条                                                                                                                                                                                                                                                                                                                          |
| `./page`          | 应用在工作台里放自己的页面时用的控件与判定，见「应用自己的页面与本机数据」                                                                                                                                                                                                                                                        |
| `./schema`        | 数据模式清单的生成与核对，供使用方的生成脚本调用                                                                                                                                                                                                                                                                                  |
| `./server`        | 命令服务的装配、安装与核对，部署用的文件在哪里（`deploymentFiles()`），以及脚本要用的只读访问 `CollaborationReader`、发命令的翻译 `entryRequestOf()` / `adminReplyOf()` 与权限常量。命令 `rx-admin-collaboration`（安装等一次性操作）、`rx-admin-collaboration-serve`（Node 服务）与 `server/bootstrap.ts`、`server/main.ts` 相同 |
| `./tailwind.css`  | Tailwind 的扫描入口                                                                                                                                                                                                                                                                                                               |
| `./testing*`      | 五个入口、用例清单 `./testing/cases.json` 与起停一次性栈的命令 `./testing/stack`，只给应用的测试与核对脚本用，见[测试支持](#测试支持)                                                                                                                                                                                             |

**在本仓库里。** 同一个入口有两份：Vite、Angular、vitest 与 tsc 用源码（前两个与 tsc 靠配置里的 `@aiao/source` 条件，vitest 靠 `scripts/source-alias.mjs`，按路径引用本包源码的 esbuild 打包脚本用它导出的插件）；普通 Node 脚本与 Playwright 用 `pnpm nx run rx-collaboration:build` 编译到 `dist/` 的那一份，布局与打出的包相同，另带脚本用的夹具；用例清单也由它写出，所以只改用例也要重新构建。两个 e2e 项目的类型检查也读 `dist/` 里的类型声明，与 Playwright 加载的是同一份。用到 `dist/` 的 Nx 目标要依赖 `build`；不经 Nx 直接用 `node` 或 `tsc` 跑时先自己构建一次，改了源码再构建。`.` 与 `./testing` 引入表格库 VTable，它的产物普通 Node 加载不了，脚本用其余入口。

**从带订单的旧包升级。** 订单原来在这个包里，现在是模板自己的业务。以前装的 tgz 如果用到下面这些，换包时要一起改；没用到就不用动：

| 去掉的                                                                                               | 改用                                                                                                                                                                 |
| ---------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.` 的订单导出（`OrderBook`、`mountOrderPage()`、`orderDatabaseOptions()` 等）                       | 从 [`rx-admin-template/packages/orders/`](https://github.com/aiao-io/aiao/tree/1196d0fb/rx-admin-template/packages/orders/) 复制源码，或自己写页面，控件取自 `/page` |
| `./auth` 的 `ORDER_PAGE`                                                                             | 自己写一份 `WorkbenchPageEntry`                                                                                                                                      |
| `mountAccount({ deviceData: { orderDatabase } })`                                                    | `registerAppLocalData()`                                                                                                                                             |
| 功能权限表的 `orders-*` 四行                                                                         | 自己的功能表，用 `appFeatureState()` 判定                                                                                                                            |
| 订单的 141 条词条                                                                                    | `registerMessages()`，译文放进自己的翻译运行时                                                                                                                       |
| 商品的 7 条词条（4 个标签与合并被拒的 3 句说明）                                                     | 同上，写法见 [`rx-admin-template/packages/orders/src/messages.ts`](https://github.com/aiao-io/aiao/blob/1196d0fb/rx-admin-template/packages/orders/src/messages.ts)  |
| 离线脚本默认应答 `/orders`                                                                           | `offlineShell: offlineShellFor(pages)`；已装过旧版的浏览器要联网打开一次，换成带 `pages` 的脚本地址之后，离线时才能直接打开自己的页面                                |
| `./testing/e2e` 的 `customerOrders()`、`orderLimits()`，与类型 `CustomerOrderFixture`、`OrderLimits` | 从模板的 `apps/fullstack-e2e/e2e/shell/orders-support.ts` 复制。自己的夹具也要改整个栈共用的状态时，先调用这个入口新给的 `requireSingleWorker()`                     |

**从 0.0.33 或更早的包升级。** 那时独占一个库的安装总是把模板的商城一起装上，现在的包里没有它：

- 库里带着商城：不给目录时，安装在动库之前就停下（`unknown-application`），写明是 `AdminOrder`、`CartItem` 等五个实体。以后每次安装与核对都给出商城的应用目录，现在是管理台模板的 `packages/shop-server/shop/`。商品、购物车、订单与日志都不变。
- 不想要商城了，按次序做三步：
  1. 带着这个目录升级一次。要留的订单先备份，下一步之后找不回来；
  2. 照里面 `migrations.json` 各条的 `rollback`，从最后一份往前撤销。语句删掉商城的表，连同它们在日志登记表、`public.rx_change` 与 `public.rx_change_history` 里的行；工作台里的商品记录不动。语句要执行全：漏了后两张表，订单的内容还在里面，下一步的核对也会把它们报成 `seed rows`，以非零退出；
  3. 紧接着不带目录安装一次，以后都不带。
- 宿主模式的库从来没有商城，上面几步都不用做，也不要给 `ADMIN_INSTALL_APPLICATION`：应用目录只用在独占的库上，宿主模式给了它，动库之前就报错。这一版的平台 SQL 比 0.0.33 的新，宿主先照[升级平台 SQL](#升级平台-sql)升级，再装新包。
- 库里的 `admin_private.catalog_item_ids` 是旧包建的，记着哪个商品标识归哪个工作台，没有商品的内容。只有商城的触发器读写它。新包不再建它，也不删，安装核对不看它。能不能删，看是哪种库：
  - 独占的库不要删。装着商城时在用；撤掉商城之后，原来的认领还在里面，以后再装商城照旧按它判定。
  - 宿主模式的库可以留着，也可以在宿主自己的迁移里删：`DROP TABLE IF EXISTS admin_private.catalog_item_ids;`。那里没装过商城的触发器，它一直是空的，没有东西依赖它。以后再装 0.0.33 或更早的包，会重新建一张空的。
- `exampleMigrations` 还在，固定是空清单，按它筛迁移的写法照样能用；下一个版本删掉。
- 命令入口的 `GET /catalog/manifest` 与 `GET /catalog/snapshot` 删掉了，现在和不认识的地址一样答复：没带令牌 401，带了令牌 409。用着它们的，自己架一个目录服务，例子是 Admin 模板的 `packages/shop-server`（ADMIN-US-293）；页面先换到新地址，再换这一版的命令入口。
- `catalog: false` 还能写，不再起作用；下一个版本删掉。

安装数据库用的产品迁移、安装基线与平台 SQL 都在包里，`packageFiles()` 给出它们的目录。把服务端打成单个文件时包里的目录不在旁边，要显式传 `migrations`、`platform`、`team` 与 `baseline`，不传就报错，不会去用别处的同名目录。

### 带上应用自己的迁移

库归应用独用，应用又有自己的表、函数或触发器时，把它们放进一个目录，和协作包一起装、一起核对：

```text
<应用目录>/
  migrations/*.sql         应用的迁移
  install-baseline.json    应用自己那部分安装基线，由下面的命令生成
```

```bash
export ADMIN_OWNER_DATABASE_URL=… ADMIN_INSTALL_APPLICATION=/绝对路径/应用目录
pnpm exec rx-admin-collaboration --install
pnpm exec rx-admin-collaboration --verify-install
```

程序里对应 `installAdmin(connection, { application })` 与 `verifyInstallSet(connection, { application })`，`application` 是目录。本仓库的 `tests/fixtures/sample-application/` 是一个完整的例子，不进 tgz。

- **次序。** 协作包的迁移全部执行完，再按文件名执行应用的。每次安装都从头执行一遍，所以应用的迁移也要能重复执行。
- **每个迁移恰好一个事务**，`BEGIN;` 开头、`COMMIT;` 结尾，`COMMIT;` 前面紧挨着下面这一段。它找出读了成员数据却不核对邮箱验证的函数与视图，有就报错，整个文件回滚。少了这一段的目录，安装在动库之前就拒绝；装好以后再手工加进去的，`--verify-install` 会报出来。

```sql
DO $$
DECLARE
  v_paths text;
BEGIN
  SELECT pg_catalog.string_agg(path, ', ') FROM admin_private.unverified_read_paths() AS path INTO v_paths;
  IF v_paths IS NOT NULL THEN
    RAISE EXCEPTION 'read checks without email verification: %', v_paths
      USING ERRCODE = '55000', HINT = 'Decide in a function with admin_private.can_read(), in a view or policy with admin_private.caller_can_read() plus admin_private.caller_verified(), or call admin_private.caller_verified() in the condition';
  END IF;
END $$;
```

- **可以换掉两个平台函数**：`rx_caller_buckets()`（能读哪些分区）与 `rx_caller_can_edit()`（能不能看一行的变更历史）。升级平台 SQL 时，安装在同一个事务里把应用的版本放回去，中途不会出现平台默认的版本。授权函数 `rx_caller_grants()` 归协作包，不能换。
- **基线只写应用新增的东西**，加上换掉的那两个函数的摘要；挂在 `rx_team.records` 上的触发器也写在里面。改写了协作包的条目，或者带了角色、成员命令的守卫，安装在动库之前停下，逐条列出。
- **协作包的其他函数与视图都不要改写**，`admin_private` 里的也一样，例如决定谁能读的 `can_read()`；应用自己的函数放进这个模式时，名字不要撞上。下面生成基线的命令会比对，改写或删掉了哪一个就报错，不写文件。安装与 `--verify-install` 多半认不出来，所以迁移每次改过都要重新生成基线。
- **登记日志**用例子里的 `ensure_sync_registration()`：没登记过才登记，一致时什么都不做，有偏差就停下来写明是哪一项。协作包不替应用准备它，照抄进自己的迁移。
- **以后每次安装与核对都给同一个目录。** 漏给或给错时，只要库里登记过日志的表有协作包和给出的应用都不认识的，安装就在执行平台脚本之前停下，写明是哪几个，库里没有变化。
- **应用一张表都没登记过时认不出来。** 这时漏给目录，安装照样做完，上面那两个平台函数回到平台默认，应用别的对象还在。带上目录再装一次就换回来。

迁移变了就重新生成基线。给一个空的 Supabase 库，只为生成用，用完删掉：

```bash
ADMIN_OWNER_DATABASE_URL=<空库> ADMIN_INSTALL_APPLICATION=/绝对路径/应用目录 pnpm exec rx-admin-collaboration --application-baseline
```

它装好协作包，执行应用的迁移，把多出来的写进 `install-baseline.json`。评审时逐行看差异：多出来的执行权与表权限，就是新开的口子。在本仓库里对应的是 `pnpm nx run rx-collaboration:application-baseline`。

宿主模式不收应用目录：那种装法由应用自己执行迁移，见下一节。

### 装进已有业务的数据库

库里已经有自己的表时用宿主模式：

```bash
ADMIN_OWNER_DATABASE_URL=… ADMIN_INSTALL_MODE=host pnpm exec rx-admin-collaboration --install
ADMIN_OWNER_DATABASE_URL=… ADMIN_INSTALL_MODE=host pnpm exec rx-admin-collaboration --verify-install
```

程序里对应 `installAdmin(connection, { mode: 'host' })` 与 `verifyInstallSet(connection, { mode: 'host' })`。与默认方式的不同：

- 平台的日志 SQL（包里 `docker/sql` 的 01、02、04 与 `production/rx-change-grants.sql`）由宿主先装、自己升级。没装齐就停止；是旧版也停止，并按次序写出要执行哪几份。首次安装和以后的升级都写进宿主自己的迁移，不要照着报错逐个手工执行，见[升级平台 SQL](#升级平台-sql)。安装不执行任何平台脚本，宿主改过的分区函数、编辑判定都不会被换掉。01 会放开宿主自己的表，跑它之前先看[先记下自己的授权](#先记下自己的授权)。
- 首次安装时，`public` 里已有协作包要用的名字（例如宿主自己的 `admin_notifications`）就停止并列出它们，库里没有任何变化。改名或挪开之后再装。
- 只装 `rx_team` SQL 与协作包的迁移，应用自己的迁移由宿主自己执行。宿主原有的对象只有授权函数 `rx_caller_grants()` 换成协作包的版本；自己装过 `rx_team` SQL 的，再看[已经在用 `rx_team` 的库](#已经在用-rx_team-的库)。
- 宿主自己的视图、函数与策略不受管：名字以 `admin_` 开头的视图照旧能写，直接读 `rx_team` 或成员表的函数不挡安装，放在 `admin_private` 里的函数也一样。不要用协作包已有的函数名建自己的函数，参数不同也不行：核对按名字认，会把它当成协作包的而停下安装。自己的表不要放进 `admin_private`：每次安装都会收回访客与登录账号在这个模式全部表上的权限。
- 核对按 `supabase/install-baseline-host.json`，只看协作包自己的对象。宿主可以在 `rx_team` 的表上挂自己的触发器，名字不要以 `admin_` 开头。
- 安装方式记在库里。之后换一种方式安装会被拒绝，不会误把平台脚本重放到宿主的库上。

顺序是：平台 SQL → 这里的安装 → 宿主自己的 SQL。安装可以重复执行；宿主重放平台的 04 会把 `rx_caller_grants()` 换回平台默认，重放 `rx_team` 的 03 会去掉平台那个邀请预览的准入，所以每次升级平台 SQL 之后都要再装一次。

**调用安装之前，宿主自己先核对是不是那个库。** 安装只认得平台 SQL、协作包自己的对象和重名，不知道宿主该有哪些表。连错了库，那个库的平台 SQL 又恰好是这一版，整套协作包会照样装进去，核对也通过。所以在宿主的部署脚本里先查一张自己的表，挑安装之前就该有的。新库第一次部署时，这张表要建在安装之前的迁移里；用到协作包对象的迁移仍排在安装之后：

```ts
const { rows } = await connection.query("SELECT to_regclass('my_app.documents') IS NOT NULL AS found");
if (!rows[0].found)
  throw new Error('库里没有 my_app.documents：检查连接地址，或者先执行应用里排在安装之前的迁移（含平台 SQL）');
await installAdmin(connection, { mode: 'host' });
```

有人在用时重装，个别请求会多等一会儿或报一次错。`rx_team` SQL 与产品迁移逐个文件执行，某个文件被数据库当成死锁退掉时，安装只把那一个再执行一遍，输出里有一行 `<文件名>: deadlock with other sessions`；连着十遍都这样才报 `deadlock detected` 停下，再装一次就接着装完。

从早先的版本升级：那时给宿主的 `admin_*` 视图也挂了拒写触发器，重装时摘掉。视图归别的角色所有、安装的连接摘不掉时，安装停下并列出每个视图要由所有者执行的 `DROP TRIGGER` 语句，执行之后再装一次。

装回早先的版本：0.0.31 之前的文件还没有收回审计表序列的权限，先执行 `GRANT USAGE, SELECT, UPDATE ON SEQUENCE public.admin_audit_seq_seq TO anon, authenticated;` 再装，否则核对报 `lost USAGE, SELECT, UPDATE on admin_audit_seq_seq` 并停下。之后再升级时会重新收回。

宿主自己的行级权限也读 `rx_caller_grants()`，所以宿主模式照平台默认：登录就有自己的个人分区，不论邮箱有没有确认；访客能执行、得到空。协作包的两种作用域（`team:<团队>` 与 `team:<团队>:app:<应用>`）仍只交给邮箱已确认的成员。独占一个库时更严：邮箱没确认的账号什么都得不到，访客不能执行。

**准入**：除了是成员，还要看账号有没有停用、令牌是不是给本应用的，就把默认放行的 `admin_private.host_admits_caller()` 换成自己的判断。不放行的账号读不到工作台，看不到发给他的邀请（协作包的与平台的 `rx_team_invitation_preview()` 都一样），也不能动成员与邀请；个人分区不受影响。重装保留宿主的版本：

```sql
CREATE OR REPLACE FUNCTION admin_private.host_admits_caller() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT NOT EXISTS (SELECT 1 FROM my_app.disabled_accounts d WHERE d.user_id = auth.uid())
$$;
```

这个函数要遵守八条：

- 只有答 `true` 才放行，`false`、`NULL` 与抛错都不放行。
- 不放行就答 `false`，不要抛错：错误不会交给调用者，只写进数据库日志（`admin_private.host_admits_caller failed`）。成员突然什么都读不到时，先查这条日志。
- 要看成员就读 `rx_team.members`。不要调用 `caller_verified()`、`can_read()`、`can_manage()` 与 `rx_caller_grants()`，也不要读协作包的 `public.admin_*` 视图，经自己的函数或视图转到它们也不行：它们会回头问这个函数，结果谁都不放行。`admin_private.memberships`、`caller_can_read()` 与 `caller_can_manage()` 不会回头问，但它们是协作包内部的，也不要直接用。安装会照各自的定义逐层查，查到就停下，并写出是准入函数里的哪一个名字。它只看提到的名字：你自己的别名、列或变量恰好与协作包的视图或函数同名而被拦下时，换个名字即可。
- 查不出来的要自己留意，例如：用 `EXECUTE` 拼出来执行的 SQL、`U&"…"` 写法的名字、有几个同名重载的函数、函数体里自己改 `search_path` 之后没写模式的名字、经运算符或参数默认值调用的函数、SQL 与 plpgsql 之外的语言写的函数，以及表上的行级策略。这些装得上，读取时一绕回来就报错、按不放行处理，原因写在同一条数据库日志里。
- 不要把这个错误接住：准入函数和它调用的函数里不要写 `EXCEPTION WHEN assert_failure`、`WHEN plpgsql_error`，也不要用别的语言接住一切错误（`WHEN OTHERS` 接不住它，可以写）。接住之后协作包就不知道绕回来过，该拦下的人可能被放行。自己的函数只要用到协作包的函数或视图，也不要标成 `IMMUTABLE` 或 `PARALLEL SAFE`：标成 `IMMUTABLE` 时数据库会记住算过的答案，同样可能放行。
- 你自己的表也要按准入挡人时，策略里写 `(SELECT admin_private.caller_verified())`（它另要邮箱已确认，登录账号都能执行）。外面这层 `SELECT` 不能省：带着它一条语句只问一次，不带会逐行问，读一万行就问宿主一万次。不要直接调用这个函数：绕回来时不放行，只在经协作包问它的时候有效。
- 声明为 `STABLE`。读一次投影问它一次，不随行数增加；带总数的读取（`Prefer: count=exact`）与审核收件箱问两次。
- 要快，并认得任何登录账号，不只是成员：登录但不是成员的人读投影时也会问到它。一个请求把几个投影嵌在一起读时，问它几次由数据库的执行计划定；它很慢的话，别人能从用时猜出有没有某一行。

命令服务以专用角色连库，那里没有 `auth.uid()`，这个函数管不到它：同一个判断要在下面的令牌校验里再做一次。

**合并事务里的检查**：宿主的触发器可以拒绝一次合并，整笔回滚。用 SQLSTATE `ZA001`（`hostRefusalState`），消息原样显示给用户，`DETAIL` 是给程序看的原因，可以不给。[带应用目录](#带上应用自己的迁移)的安装也这样写：

```sql
RAISE EXCEPTION '模板缺少封面' USING ERRCODE = 'ZA001', DETAIL = 'missing-cover';
```

英文界面要显示译文时，做两件事：用 `registerMessages()` 登记同一句原文，再把这句的中英文都放进应用自己的翻译运行时，键是 `collaboration.<中文原文>`，见[「补词条」](#应用自己的页面与本机数据)。只登记、不放词条，中英文界面显示的都是这个键。译文按整句原文查找，所以消息要写成固定的一句：带取值的（例如写进模板名）找不到译文，哪种界面都显示原文，也不要登记。

触发器往自己的表里写、又有唯一约束时，不要让唯一冲突自己报出来：命令服务只会把整笔重来几次，还不行就回服务错误。写成 `INSERT … ON CONFLICT DO NOTHING`，紧接着另起一条查询看这一行归谁，不是自己的就用 `ZA001` 拒绝。两次合并同时抢一个值时，后到的会等先到的结束，再得到准确的说明。

#### 先记下自己的授权

平台的 01 把当时 `public` 里的每张表、视图与序列都授给访客和登录账号（`anon`、`authenticated`），`production/rx-change-grants.sql` 只收回平台自己的对象。`public` 里已经有自己的表时，按下面的顺序装。四个脚本自己不开事务，第 1～4 步放进同一个事务，别人就看不到放开的那一段；不能放进一个事务时，先停掉对外的服务。

01 已经跑过的库，第 1 步记下的是放开之后的样子，恢复不回原来的授权：先从备份或自己的迁移里把自己那些表的授权找回来，再从第 1 步做。

01 另外改两样，下面的记录与恢复管不到，跑它之前先处理：

- 它把 `public` 模式的 `USAGE` 授给访客与登录账号，平台要用，不能再收回。原来靠关上这个模式挡访客的，先把授给 `PUBLIC` 与 `anon` 的收干净：自己函数的执行权（函数默认人人能执行），表、视图与序列上的全部权限；登录账号也挡在外面的，`authenticated` 一样收。没收掉的，第 1 步当成原有的授权记下、第 3 步留着，第 4 步也核对不出来。Supabase 的默认权限把新建的表直接授给这两个角色，以后还要建表就用建表的角色执行 `ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon;`，序列同理；新建的函数逐个收。
- 它在 `public` 里建 `update_updated_at_column()`，写的是 `"updatedAt"` 列。自己已有同名函数的先改名：`ALTER FUNCTION public.update_updated_at_column() RENAME TO …`，挂着它的触发器照旧。

访客或登录账号带着 `WITH GRANT OPTION` 拿到某一列的权限、又转授给过别的角色时，先收回转授的那些，装完再授一次。否则第 3 步报 `dependent privileges exist`，一项都不恢复。

1. 跑 01 之前，记下自己的授权，没有授权的也记：

   ```sql
   CREATE SCHEMA host_grants;
   CREATE TABLE host_grants.relations AS
     SELECT c.oid AS id, format('%s public.%I', CASE c.relkind WHEN 'S' THEN 'SEQUENCE' ELSE 'TABLE' END, c.relname) AS target
     FROM pg_class c
     WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p', 'v', 'm', 'f', 'S')
       -- 平台自己的表与序列不记，它们的授权由平台的脚本定
       AND c.relname NOT IN ('rx_change', 'rx_branch', 'rx_branch_owner', 'rx_sync_entity', 'rx_backend',
         'rx_change_history', 'rx_change_pending', 'rx_push_receipt', 'rx_push_client', 'rx_change_before_rebuild',
         'rx_change_id_seq', 'rx_change_history_id_seq', 'rx_change_pending_seq_seq');
   CREATE VIEW host_grants.now AS
     SELECT r.target, g.columns, pg_get_userbyid(a.grantee) AS role, a.privilege_type AS privilege, a.is_grantable
     FROM host_grants.relations r
     CROSS JOIN LATERAL (
       SELECT c.relacl AS acl, '' AS columns FROM pg_class c WHERE c.oid = r.id
       UNION ALL
       SELECT t.attacl, format('(%I)', t.attname) FROM pg_attribute t WHERE t.attrelid = r.id AND NOT t.attisdropped
     ) g
     CROSS JOIN LATERAL aclexplode(g.acl) a
     WHERE pg_get_userbyid(a.grantee) IN ('anon', 'authenticated');
   CREATE TABLE host_grants.before AS TABLE host_grants.now;
   ```

2. 依次跑 01、02、04 与 `production/rx-change-grants.sql`。
3. 恢复：只收回 01 加上的，再补回随之丢掉的列授权：

   ```sql
   DO $$
   DECLARE
     v_statement text;
   BEGIN
     FOR v_statement IN
       SELECT format('REVOKE %s %s ON %s FROM %s', privilege, columns, target, role)
       FROM (TABLE host_grants.now EXCEPT TABLE host_grants.before) AS added
     LOOP
       EXECUTE v_statement;
     END LOOP;
     FOR v_statement IN
       SELECT format('GRANT %s %s ON %s TO %s', privilege, columns, target, role)
         || CASE WHEN is_grantable THEN ' WITH GRANT OPTION' ELSE '' END
       FROM (TABLE host_grants.before EXCEPT TABLE host_grants.now) AS lost
     LOOP
       EXECUTE v_statement;
     END LOOP;
   END $$;
   ```

4. 核对，一行都没有才算恢复好：

   ```sql
   (TABLE host_grants.now EXCEPT TABLE host_grants.before)
   UNION ALL
   (TABLE host_grants.before EXCEPT TABLE host_grants.now);
   ```

5. 删掉记录：

   ```sql
   DROP SCHEMA host_grants CASCADE;
   ```

五步都用自己那些表的所有者执行。以后升级平台 SQL 不要重跑 01，见下一节。

#### 升级平台 SQL

宿主的平台日志 SQL 比包里的旧，安装就停下来（`host-platform-outdated`），什么都没改。报错按次序列出要执行的脚本，那是给宿主写迁移用的，不要在库上逐个手工执行：

- 每一份单独执行就各自生效，中途有一段用的是平台默认的函数，成员读不到工作台；
- 手工执行的，宿主的迁移记录里没有，别的环境与以后重建的库会漏掉。

宿主的迁移有编号的，新加一个编号，不要改已经执行过的那一份。内容用包里 `docker/sql` 的脚本，按次序放进同一个事务，事务开头写 `SET LOCAL statement_timeout = 0;`（脚本自己不开事务）：

1. `production/rx-sync-access-upgrade.sql`、`02-rx-sync-functions.sql`、`04-rx-utils-functions.sql`；
2. 这几份把 `rx_caller_buckets()`、`rx_caller_grants()`、`rx_caller_can_edit()` 换回平台默认，照升级之前的定义重建（事先用 `pg_get_functiondef()` 记下）。装过协作包的，`rx_caller_grants()` 是协作包的版本，一样要重建。自己也有登记了日志的表的，再执行 `@aiao/supabase-sql` 的 `entityTablesSql()` 照实体生成的补齐脚本；
3. `production/rx-change-log-rebuild.sql`：照业务表重做日志。做过的不再做，除非上一步的补齐脚本这次又改动了有记录的表，或者升级之后自己登记过表、加过列。它停下来列出内容时，看过之后照提示在事务开头加上 `SET LOCAL rx.change_log_fill = 'public.items."giftNote", public.items.size';` 或 `SET LOCAL rx.change_log_confirmed = 'on';`；
4. `production/rx-change-grants.sql`。

之后再装一次协作包。更多说明在仓库的 `website/docs/adapters/supabase.md`「从旧版本升级」。

**平台 SQL 升级了、新包还没装上时**，先看第 2 步做了没有：

- 在同一个事务里把 `rx_caller_grants()` 放回去了：成员照常读写，旧包与新包的核对都通过。
- 漏了：库里是平台默认的那一个，它不认协作包的作用域，成员读不到工作台。旧包与新包的 `--verify-install` 都报 `rx_caller_grants() is not the product migration version`。协作包自己的命令服务启动时不核对库，照样起得来；宿主在启动之前自己核对函数或安装的，服务就起不来，退回旧版也一样。

漏了又想只退应用的，先让新包的安装通过，授权函数就换回来了，再退应用。0.0.33 的命令服务在新包装好的库上起得来，推送与合并也照常。

这个事务当成停机来安排：从第一份脚本起，`public` 里的表都锁着，宿主自己的也在内，事务结束之前读和写都在等，Supabase 上登录也在等，旧日志每一万条大约三四秒。有人一直占着表，等满一分钟就停下来，什么都没改：让那个会话结束，再执行一遍。

误跑过 01 的旧版平台也照这四步升级，不要先单独跑权限脚本，它在旧版平台上跑不了。这四步只收回平台自己的对象，自己那些表的授权照上一节找回来。

退回旧版也是同一个事务：旧版的 02、04，照第 2 步重建三个函数，包里的 `production/rx-change-log-downgrade.sql`，旧版的 `production/rx-change-grants.sql`。碰上正在推送、报 `deadlock detected` 或 `lock timeout` 时什么都没改，再执行一遍。

#### 已经在用 `rx_team` 的库

宿主自己已经装了 `@aiao/rx-plugin-team` 的 SQL、`rx_team.teams` 里有自己的行时，安装之后：

- 没有用协作包建过工作台的行（`admin_private.workspaces` 里没有它）仍是宿主自己的，直接建在平台上的工作台不算：邀请、预览、拒绝、调权限与退出照平台的规则，协作包不改写邀请里的权限，不问准入，也不写审计与通知。协作包的 `--add-member` 不能用在这些行上。
- 用协作包建了工作台的行按协作包的规则走。在自己已有的行上建工作台，规则从那时起生效；先给每个成员补上邮箱（`rx_team.members.email`），空着时成员命令会报错。删掉它的最后一个工作台时，这一行连同成员与邀请一起删除；自己另有直接建在平台上的工作台时才留下，从此照平台的规则走，只有最后一名管理员与邀请权限组合的限制还在。所以给工作台用新的标识。
- `rx_team` 里的表、`public` 的 `rx_team_*` 函数与平台自己的触发器重装成包里带的版本。六个成员与邀请命令重新授给登录账号，收回访客与 `PUBLIC` 的执行权。
- `public` 里客户端能执行的 `rx_team_*` 函数只能是平台的那几个，宿主自己加的会让安装停止，换个名字。
- `rx_caller_grants()` 换成协作包的版本，宿主加进去的作用域没有了。成员照旧得到 `team:<标识>`，另要 `admin_private.host_admits_caller()` 放行；邮箱没确认的账号也有自己的个人分区，平台的 08 不给。
- `public.rx_team_refs` 挂上拒写触发器，只能读。

### 服务自己不验签

服务不能持有签名密钥、令牌要交给别处验时，给出 `verifier`，签名密钥与签发者的环境变量就都不读：

```ts
import { TokenRejection, collaborationService } from '@aiao/rx-collaboration/server';

const { server, pool } = collaborationService(process.env, {
  verifier: {
    async verify(token) {
      const session = await askPlatform(token);
      if (!session) throw new TokenRejection('invalid');
      if (session.disabled) throw new TokenRejection('forbidden');
      return { sub: session.userId, email: session.email };
    }
  }
});
```

`invalid`、`forbidden`、`unavailable` 分别是 401、403、503；抛出别的错误按 500 回应并上报。

### 同一来源下还有别的应用

应用不占站点根（例如用户端在 `/`、管理端在 `/admin/`）时，在挂载任何界面之前登记子路径。协作包交给 `navigate` 的、从 `route` 读的都是不带子路径的路由路径，只有写进链接与读浏览器地址时换算：

```ts
import { setBasePath } from '@aiao/rx-collaboration/auth';

setBasePath('/admin/');
```

自带的离线外壳占用站点根，会顶掉别的应用注册在那里的脚本。`mountCollaboration()` 的 `offlineShell` 给 `false` 时不注册，给 `{ script, scope }` 时注册使用方自己的脚本，这个脚本要应答下面的 `cache-shell` 消息。

#### 用自己的离线脚本

脚本激活之后，协作页面把已加载的资源交给它缓存，并等它应答：

- **消息**：`{ type: 'cache-shell', urls, version }`。`urls` 是资源的完整地址，没有筛过，接口请求与别的来源也在其中，只挑自己的静态资源；页面文档不在其中，要自己加上。`version` 是应用版本，按页面上 `<script type="module" src>` 的地址算，发布后入口脚本换了文件名它就变；页面上没有这种脚本时它一直是 `app-811c9dc5`，要自己区分版本。
- **应答**：页面文档、脚本、样式与 wasm 都写进缓存之后发 `event.ports[0].postMessage({ ok: true })`，取不到或写不进时发 `{ ok: false }`。
- **时限**：页面等应答 30 秒，到时提示失败；脚本可以接着做完，下次打开就能离线。自己取资源也要设时限，按「多久没有进展」算、短于 30 秒（示例是 25 秒没有新的答复或内容）：消息是一条接一条做的，一个没有答复的请求会挡住后面所有的；按总时长算，连接慢的设备每次都做不完。
- **次数**：打开一次协作页面会收到不止一条，版本相同，有的只带后来加载的脚本、样式与 wasm。往这一版的缓存里加，不要先清空它。
- **先后**：一条做完再做下一条。发布之后新旧两个版本的页面会同时发来，交错着做会互相删掉对方的缓存，两边却都应答成功。
- **资源**：都取到了才写。不少服务器对不存在的文件答 200 和页面文档，`content-type` 是 `text/html` 的不能当脚本存，按取不到处理。图标与字体不能影响结果：先存完别的、应答之后再一个一个补，取不到、没有答复或写不进都不管；一起取时，几个没有答复的会占满连接，后面的消息取不到东西。浏览器会自己请求 `/favicon.ico`，它也在 `urls` 里，应用未必有这个文件。
- **页面文档**：每次都取，它引用的脚本与样式表都在这一版的缓存里才存，相对地址按文档的 `<base href>` 解析。配不上时留着这一版已存的那份；一份都没有时应答失败，只删这条消息新建的那一版，别的版本留着。平时打开页面取到的文档不要存，它的脚本可能还没取到。
  - 缺模块脚本：发布前后取到的可能是另一版的文档，与这一版的脚本配不上，离线打开是空白的。
  - 没有 `<script type="module" src>`，而 `version` 不是 `app-811c9dc5`：交来清单的页面有这种脚本，取到的却没有，是另一版的文档或维护页，算配不上，新版本第一次来缓存时也一样。
  - 没有，`version` 也是 `app-811c9dc5`：应用的入口就不是这种脚本，版本一直不变，每次都要换上新的文档。这样的应用分不出维护页，维护时答 503，不要答 200。发布之后还开着的旧页面也会换上新的文档，新版本按需加载的脚本要等打开一次新页面才缓存。入口写在页面里的（内联的模块脚本，或内联的 `import()`），脚本地址查不出来：这时应答照样成功，离线打开却是空白的，直到联网打开一次新版；用下面的示例还要再进一次协作页面。
  - 文档里没有，运行时才插入 `<script type="module" src>` 的（加载器、统计、小组件）：`version` 按插入之后的页面算，取到的文档总是配不上，每次都应答失败。要离线可用，就把模块入口直接写进文档。
  - 缺普通脚本或样式表：只改了它们的发布，版本没变。随文档一起取下来，取不到就算配不上。
  - 写在 `<script>` 正文里的标签（例如 `document.write` 要写的）与注释掉的都不算引用。
- **按请求存的资源**：示例只存 `urls` 里的。自己的脚本还按请求存时，写进最新的、已经有页面文档的那一版，不要写进正在存的那一版：它没存成被删掉时，别的标签页刚存的会一起丢。
- **查找**：离线时查缓存带上 `ignoreVary`，否则服务器给脚本加了 `Vary: Origin` 时找不到，页面打开是空白的。

脚本不应答或应答失败时，协作页面显示「离线页面缓存失败：离线时可能打不开页面，在线使用不受影响」，下次打开协作页面再试。已有的脚本（例如 Workbox 生成的）自己缓存了全部产物时，加上消息处理、确认缓存完成后应答即可；不想接这条消息就给 `offlineShell: false`，自己注册脚本。

最小的脚本，应用在 `/admin/`：

```js
const PREFIX = 'admin-shell:';
const shell = new URL('/admin/', self.location.origin).href;
const cacheable = url => url.startsWith(shell) && /\.(js|css|woff2?|wasm|ico)$/.test(url);
const byAddress = { ignoreVary: true };

// 图标与字体缺了页面照样能用
const optional = url => /\.(woff2?|ico)$/.test(url);

// 交给 work 一个取地址的函数。来一个答复、来一段内容都重新计时，连续 25 秒没有进展就全部中止；不按总时长算，连接慢的也存得完
async function download(work) {
  const controller = new AbortController();
  let timer;
  const progress = () => {
    clearTimeout(timer);
    timer = setTimeout(() => controller.abort(), 25_000);
  };
  const transform = (chunk, stream) => {
    progress();
    stream.enqueue(chunk);
  };
  const get = async (url, init) => {
    const response = await fetch(url, { ...init, signal: controller.signal });
    progress();
    const content = await new Response(response.body?.pipeThrough(new TransformStream({ transform }))).blob();
    // 重新包一份：地址有跳转时，浏览器不肯用跳转得到的答复打开页面
    return new Response(content, response);
  };
  progress();
  try {
    return await work(get);
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

// 不存在的文件，服务器可能答 200 和页面文档
async function load(get, url) {
  const response = await get(url);
  const page = /^text\/html\b/i.test(response.headers.get('content-type') ?? '');
  if (!response.ok || page) throw new Error(`${url}: ${response.status} is not the asset`);
  return response;
}

// 都取到了才写
async function cacheAssets(cache, urls) {
  const answers = await download(get => Promise.all(urls.map(async url => [url, await load(get, url)])));
  await Promise.all(answers.map(([url, response]) => cache.put(url, response)));
}

// 取到一个存一个，取不到、没有答复或写不进的都不管；一个做完再取下一个，没有答复的不会占满连接
async function cacheOptional(cache, urls) {
  for (const url of urls) {
    await download(async get => cache.put(url, await load(get, url))).catch(() => undefined);
  }
}

const isModule = tag => /^<script\b.*\stype=["']?module\b/is.test(tag);
const isClassic = tag =>
  /^<script\b/i.test(tag) &&
  !/\snomodule\b/i.test(tag) &&
  !/\stype=["']?(?!(text|application)\/javascript\b)[^"'\s>]/i.test(tag);
const isStylesheet = tag => /^<link\b.*\srel=["']?stylesheet\b/is.test(tag);

// 页面文档引用的、归自己缓存的脚本与样式表，地址按 <base href> 解析；modular 是有没有 <script type="module" src>，不论归谁缓存
const references = html => {
  // 注释与脚本的正文整段匹配掉，里面的标签（例如 document.write 要写的）就不会再单独匹配到；只留开头的标签
  const elements = /<!--[\s\S]*?--!?>|<script\b[^>]*>(?:[\s\S]*?<\/script\b[^>]*>)?|<(?:base|link)\b[^>]*>/gi;
  const tags = [...html.matchAll(elements)].map(([element]) => element.slice(0, element.indexOf('>') + 1));
  const values = (kind, address) =>
    tags
      .filter(tag => kind(tag))
      .map(tag => address.exec(tag)?.[1])
      .filter(Boolean);
  const source = /\ssrc=["']?([^"'\s>]+)/i;
  const target = /\shref=["']?([^"'\s>]+)/i;
  const base = new URL(values(tag => /^<base\b/i.test(tag), target)[0] ?? '', shell);
  const addresses = (kind, address) =>
    values(kind, address)
      .filter(value => URL.canParse(value, base))
      .map(value => new URL(value, base).href)
      .filter(cacheable);
  return {
    modular: values(isModule, source).length > 0,
    modules: addresses(isModule, source),
    others: [...addresses(isClassic, source), ...addresses(isStylesheet, target)]
  };
};

async function missingFrom(cache, urls) {
  const found = await Promise.all(urls.map(url => cache.match(url, byAddress)));
  return urls.filter((_, index) => !found[index]);
}

const versions = async () => (await caches.keys()).filter(name => name.startsWith(PREFIX));

// 页面上没有 <script type="module" src> 时交来的版本
const UNVERSIONED = 'app-811c9dc5';

async function cacheDocument(cache, version) {
  const response = await download(get => get(shell, { cache: 'no-cache' }));
  if (!response.ok) throw new Error(`${shell}: ${response.status}`);
  const { modular, modules, others } = references(await response.clone().text());
  try {
    // 另一版的文档，或者不是应用的页面（例如维护页）
    if ((await missingFrom(cache, modules)).length || (!modular && version !== UNVERSIONED))
      throw new Error('The page document belongs to another release');
    await cacheAssets(cache, await missingFrom(cache, others));
  } catch (error) {
    // 留着已存的那份，一份都没有才算失败
    if (await cache.match(shell, byAddress)) return;
    throw error;
  }
  await cache.put(shell, response);
}

async function cacheShell({ urls, version }) {
  const current = PREFIX + version;
  const existed = (await versions()).includes(current);
  const cache = await caches.open(current);
  const wanted = urls.filter(cacheable);
  try {
    await cacheAssets(
      cache,
      wanted.filter(url => !optional(url))
    );
    await cacheDocument(cache, version);
  } catch (error) {
    // 只删这条消息新建的，别的版本留着
    if (!existed) await caches.delete(current);
    throw error;
  }
  const stale = (await versions()).filter(name => name !== current);
  await Promise.all(stale.map(name => caches.delete(name)));
  return () => cacheOptional(cache, wanted.filter(optional));
}

// 一条做完再做下一条；图标与字体在应答之后补，不排在队里
let turn = Promise.resolve();
self.addEventListener('message', event => {
  if (event.data?.type !== 'cache-shell') return;
  const answer = ok => event.ports[0].postMessage({ ok });
  turn = turn
    .then(() => cacheShell(event.data))
    .then(
      addOptional => {
        answer(true);
        event.waitUntil(addOptional());
      },
      error => {
        console.error(error);
        answer(false);
      }
    );
  event.waitUntil(turn);
});

self.addEventListener('fetch', event => {
  const { request } = event;
  const navigation = request.mode === 'navigate';
  if (request.method !== 'GET' || !(navigation || cacheable(request.url))) return;
  event.respondWith(
    fetch(request).catch(async error => {
      const cached = await caches.match(navigation ? shell : request, byAddress);
      if (cached) return cached;
      throw error;
    })
  );
});
```

发布之后，还开着的旧页面若要重新写自己那一版的缓存（已被新版本顶掉，或还没缓存过），已经取不到它那一版的页面文档，那个页面提示离线缓存失败；新版本的缓存不受影响，离线照常打开。自带的脚本也是这样。

### 换登录方式

默认是邮箱验证码。用邮箱密码或平台统一登录时，建自己的会话并在第一次取会话之前登记，登录页由使用方提供：

```ts
import { AuthSession, registerAuthSession } from '@aiao/rx-collaboration/auth';

const session = new AuthSession('/collaboration-api', {
  createClient: (url, key, options) => sdk.createClient(url, key, options)
});
registerAuthSession(session);

await session.initialize();
await session.signIn(auth => auth.signInWithPassword({ email, password }));
```

`signIn()` 等 Auth 确认身份之后才返回；登录方式交回的错误原样抛出。

公开配置（Supabase 地址与公开 key）默认从 `/collaboration-api/config` 读。使用方有自己的配置接口时给出 `loadConfig`：

```ts
import { AuthSession, CollaborationError } from '@aiao/rx-collaboration/auth';

const session = new AuthSession('/collaboration-api', {
  loadConfig: async () => {
    const response = await fetch('/platform/config', { cache: 'no-store', signal: AbortSignal.timeout(10_000) });
    if (response.status === 503 || response.status === 504)
      throw new CollaborationError('unavailable', '服务暂时不可用，请稍后按原请求重试');
    if (!response.ok) throw new Error(`/platform/config: ${response.status}`);
    return response.json(); // { supabaseUrl, supabaseKey }
  }
});
```

连不上时会话改用此设备上次读到的配置，应用因此能离线进入。`loadConfig` 按这个约定抛错：

- `fetch` 断网、超时、中止时抛出的错误原样上抛，不要包成别的错误，否则认不出来；
- 服务有答复但暂时不可用时，抛 `CollaborationError('unavailable', …)`；
- 其余错误照常抛出。有缓存也不会改用它，`initialize()` 随之失败。

交回的值不是 `{ supabaseUrl, supabaseKey }`（包括 `null` 与 `undefined`）时，`initialize()` 抛出 `configuration`，有没有缓存都一样。

要自己设时限：连着网络却到不了服务时，请求可能一直没有结果。

### 账号菜单里的名字与链接

`mountAccount()` 默认只显示邮箱。使用方有自己的显示名或账号页时传入，不传时没有任何变化：

```ts
mountAccount(host, {
  // …其余选项
  displayName: () => profile.name,
  subscribeDisplayName: listener => profile.onChange(listener),
  links: () => [{ label: t('我的账号'), url: '/account' }]
});
```

有名字时名字在前、邮箱在下，头像与可访问名称也带上它；返回 `null` 或只有空白时只显示邮箱。链接排在「此设备上的数据」之上，地址是不带子路径的路由路径，点它走 `navigate`。两个函数每次重绘都重新读。

菜单在按 Esc、点菜单外面、Tab 或 Shift+Tab 移出时收起；「退出账号」的确认框打开时保持展开，取消之后收起，焦点回到开关。

### 不用邀请

没有邮箱登录的部署用不上邀请链接。在挂载登录页、侧栏与协作界面之前关掉，邀请的入口、页面与文案就都不出现：

```ts
import { setInvitationsEnabled } from '@aiao/rx-collaboration/auth';

setInvitationsEnabled(false);
```

它只管界面，平台的邀请命令仍按成员权限放行。成员由部署方直接加入，账号要已在认证服务里、邮箱已确认：

```bash
ADMIN_OWNER_DATABASE_URL=… ADMIN_TEAM_ID=… ADMIN_MEMBER_USER_ID=… ADMIN_MEMBER_ROLE=editor pnpm exec rx-admin-collaboration --add-member
```

`ADMIN_MEMBER_ROLE` 是 `admin`、`merger`、`editor`、`reviewer`、`viewer` 之一。已经是这个角色时什么都不做，是别的角色时拒绝，到成员页改。审计里执行者显示为「部署方」，可选的 `ADMIN_RELEASE_ID` 写明是哪次发布。宿主自己的 SQL 也可以直接调用 `admin_private.add_member(p_team_id, p_user_id, p_permissions, p_run_id)`，权限取 `./auth` 的 `rolePresets[角色]`。宿主自己先插一条停用的成员行、再经 `rx_team_set_permissions()` 授权时，`generation` 留默认的 0：审计据此写「加为成员」，否则写「重新启用」。

## 状态与事务

团队分支的本机数据在工作台库里（平台 working-tree，见下文「团队分支：工作台库与 working-tree」）：每个「用户 × 工作台」（`userId` × `teamId` × `appId`）一个库，每个分支是其中的一条 working-tree 分支；记录经模型驱动的实体列表与表单保存，每次保存都进入分支的工作树；点击推送时 `commit()` 把整棵工作树存成普通版本（作者是当前用户），装得下时是一个版本，装不下时按上限拆成几个连续的版本，再用 `exportCommits()` 取远端头之后的本机版本上传。存版本之前按服务端解析版本的同一条规则核对文本：字段或版本说明超过 10000 个字符、或有数据库存不下的字符时不存，提示写明是哪条记录的哪个字段；早先的应用已经存进版本的，把那一处改好之后照常推送或另存：先放回未推送的修改，再重新存成版本。版本是平台 working-tree 的交换记录（见「版本协议与存储」），带 UUIDv7 版本 ID 与平台算的内容指纹；上传期间的后续保存留在下一份工作树中。推送保留版本 ID、父链与作者，不把通用实体推拉当成版本图复制，失败与超时重试复用同一个幂等键与同一批版本。

服务端按固定顺序只锁命令涉及的行（见「版本协议与存储」的锁顺序），先校验当前身份与权限，再执行命令。上传版本、合并预览、审批、阻塞讨论、成员与主干保护变更共享这一裁决顺序：变更请求与主干保护的命令先对 `rx_team.teams` 行加排他锁（`FOR NO KEY UPDATE`），每条命令随后共享锁它涉及的成员行（Admin 专属命令锁调用者，以及移交的接收方、讨论里被提及的人；平台命令锁调用者，审核与合并另锁这条变更请求的审核者，改主干保护另锁规则里指定的审核人，批准时另锁开启了自动合并的人）；成员与邀请动作（ADMIN-US-290 阶段 M 起由浏览器直接调平台的 `rx_team_*` RPC）改成员行要等锁了那一行的在途命令落地，撤权因此要等那名成员自己在途的批准、合并与评论，以及正在核对他的审核、指定或自动合并的命令落地，撤权落地之后的命令一律按撤权后的成员关系裁决。只有合并（合并到主干、批准并合并、请求合并与通过后自动合并）能更新主干的业务数据；主干头、数据、逐记录变更日志、变更请求、合并版本、合并预览关联、主干保护快照和审计在同一个 PostgreSQL 事务中落地。所有普通客户端角色都只能按 RLS 读取公开投影，不能直接写入。

每次业务命令有稳定幂等键。平台命令的回执只写在平台：推送在 `rx_team.commit_operations`，变更请求与主干保护在 `rx_team.pull_operations`；Admin 专属命令的回执在 `admin_private.operations`，经投影 `admin_receipts` 读（订阅与标记通知已读不写回执）。回执两处都保留 30 天（`receiptRetentionMs`，与平台的 `teamCommitReceiptRetentionMs` 相同）：期内用原操作 ID 重试返回原结果；过期回执由之后的写事务顺手清理，最旧的先清（每个写事务 Admin 的最多 20 条，平台的最多 100 条），过期后同一 ID 按新请求裁决，版本仍按版本 ID 去重，不会重复建版本。待确认的上传记在本机分支账本里（幂等键、发出时的远端头与这次上传的最后一个版本，版本本身在工作台库的版本图里）；其他尚未确认的请求保留在此设备上，并提供回执查询与原请求重试入口；平台命令的记录连同当时发给平台的请求原样存下（`client/command-route.ts`、`client/pending-requests.ts`），重试发出的内容逐字节相同，不按新读到的状态重新翻译（推送的请求体带版本内容，不存，重试时按本机的同一批版本再翻译一遍）；回执按命令的种类向平台或 `admin_receipts` 查；两者都记下首次发出的时间，超过自动重试期限（比回执保留期早一天，留出时钟偏差）仍未确认时不再自动重发：查不到回执的普通请求交给用户选择「重新发送上次请求」或「放弃上次请求」，待上传的版本先核对远端分支头，已是它的版本就直接确认，否则提示核对后点「确认推送过期的版本」。分叉恢复通过另存为新分支完成，原分支与变更请求的远端头不被覆盖。同一页面上下文中的云端变更顺序执行，避免 Realtime 更新先于请求确认时阻挡下一操作；账号切换会取消尚未发送的旧上下文操作。

合并预览包含共同起点 B、来源 S 与目标 T 三个版本、冲突选择、冲突、数据模式与主干保护的修订号和检查，最终结果以相对目标版本 T 的字段级变更保存（浏览器读 `admin_candidates` 的变更，由 T 加变更推导出整份记录）。审批只绑定检查通过的当前合并预览；撤销审核权后再授权不会复活旧批准。未解除的退回修改与必须处理线程不会被新的合并预览或没有审批阶段的主干保护清除。多阶段审批支持人数、阶段审核人和前置阶段。合并预览尚未生成时，审核者也可对当前来源版本退回修改；批准始终要求当前合并预览及其完整检查通过。

浏览器会话由平台会话层（`@aiao/rx-adapter-supabase/session`，平台 US-237；ADMIN-US-223）持有：supabase-js 的会话沿用默认持久化，写入 `localStorage` 的 `admin-collaboration-auth:<Supabase 地址>` 键；离线冷启动按会话层记下的身份恢复（`admin-collaboration-session:<接口前缀>:identity`，只有用户 id、邮箱与会话到期时刻，不含令牌），只沿用未过期的那份。同源页面上的任何脚本注入都能读到其中的 access token 与 refresh token：协作 UI 只用文本节点渲染用户内容，模板使用方新增页面或引入第三方脚本时须保持同等约束并配置 CSP；若改用内存或 `sessionStorage` 存储会话，需要重新验证冷启动离线恢复（ADMIN-US-201 AC#5）。

离线外壳的 Service Worker（`public/collaboration-sw.js`，ADMIN-US-237）以站点根为 scope 注册，只应答工作台路由（站点根、路由清单里的段与应用登记的页面，后者写在脚本地址的 `pages` 参数里）、`/local/…` 与旧地址 `/s`、`/s/…`、`/collaboration` 的导航（共用一份外壳文档，旧地址由客户端重定向），登录页与其他地址不应答；资源只缓存同源、不带查询参数的静态资源，不缓存认证、Supabase 读取或命令接口。工作台库打开之后、或 `/local/…` 下本机数据的库连上之后，把当前已加载的资源清单交给它缓存；缓存名随应答范围升版，激活时清掉旧缓存。冷启动离线仍须有未过期的验证记录，且只能打开原用户已缓存且未锁定的分支。主动退出立即锁定本机上下文；远端撤权在在线时经撤权事件或重新验证生效。

### 实时：失效通知、撤权与在线状态

实时用平台的私有频道 `rx:team:<团队>`（`private: true`，ADMIN-US-290 阶段 E1；客户端是平台的 `TeamChannel`）。频道授权是平台 SQL 05 在 `realtime.messages` 上的两条 RLS：select 只允许在 `team:<团队>` 作用域上有 read 的成员（`extension` 为 broadcast 或 presence，按授权快照判定），insert 只允许可读成员写 presence；客户端没有任何写广播的权限，广播只由服务端写入。Realtime 在加入频道与令牌刷新（`setAuth`）时以登录用户身份试读、试写这张表来鉴权。Admin 不再另设频道与策略。

- **失效通知**（事件 `changed`）：每条改变状态的命令在事务最后一条语句里把修订号行加一，并以新修订号调用 `admin_private.broadcast(团队, 应用, 载荷)`（定义者函数，只授给专用角色），它把载荷编码成平台的形状、经平台的 `public.rx_team_broadcast()` 发出：`revision` 是 Admin 版本行的修订号，`kinds` 是加了 `admin:` 前缀的类别（`members` / `policy` / `schema` / `tasks` / `prs` / `details` / `shared` / `notices` / `audit`），`ids` 依次是 `app:<应用>`、`pr:<变更请求>` 与 `notice:<收件人>`（另有 Realtime 自动加的消息 `id`），由写回的行推导（`server/signal.ts`，编码与解码见 `team-signal.ts`），不含任何业务内容。广播是事务里的一次插入，事务落地后 Realtime 才从 WAL 读到，回滚则不发。客户端只认这个工作台的 Admin 事件（平台自己的事件与同一个 `team_id` 下别的应用的不转交），据此只重读变化的部分：工作台页的类别有变化才重读工作台页，否则只读工作台行；点到的变更请求详情标为过期（显示中的照常显示、后台重读）；被点名的成员才重读通知窗口。
- **撤权事件**（事件 `revoked`，载荷 `revision`、`userIds` 与 `keepsRead`）：平台成员表上的触发器在成员失去任何一项权限的同一事务里写入，只被降级、仍持有 read 的成员在 `keepsRead` 里。失去 read 的成员被其他成员移出在线列表，他自己的页面立即锁定（与 ADMIN-US-201 AC#7 相同的锁定路径），时限是一次广播的延迟；只被降级的不锁定，由随后的失效通知重读权限。
- **在线状态**：同一频道的 Realtime Presence，键是页面会话，载荷是 `userId`、平台自带的 `recordId`，以及 Admin 登记的在线字段：所在的应用 `appId`、当前查看的 `prId` 与所在的已登记分支 `branchId`（ADMIN-US-254 AC#2：仅在此设备的分支与主干位置为 null，名称不进载荷）；频道按 `team_id` 分，在线列表只留同一个应用的会话。只在查看位置变化时上报，订阅成功（含断线重连）后重新上报，不写数据库、不调用命令接口，也不授予任何权限。频道加入之后被服务端关闭时 `TeamChannel` 换一个新频道重新加入。离开（关闭页面、退出、被撤权锁定）即从其他成员的列表消失；网络中断（连接不再收发、也没有关闭握手）时由 Realtime 在连接空闲超时后移除，本机隔离栈实测约 60 秒（原先按 45 秒心跳过期），断网一方的页面约 50 秒后因心跳无应答显示「实时连接暂不可用」并转入重连。可见的在线列表没有变化（Presence 重复下发全量状态、非成员会话进出）时页面不重绘。显示时只保留当前有效成员；在线载荷是成员自己上报的，只作协作提示（取值经标识格式校验后以文本显示）。
- **修订号行保留**：`admin_workspace_versions.revision` 仍是同一工作台写事务的落地顺序。Broadcast 不保证送达，断线期间的消息会丢；客户端靠修订号连续性发现漏收（跳号即整页重读），重连成功或掉线时读一次工作台行，修订号比手里的新就整页重读（补齐），恢复之前不显示「已是最新」之类的结论。广播与修订号行加一在同一条语句里（`UPDATE … RETURNING` 之后直接调 `admin_private.broadcast()`），不多一次往返，写事务在修订号行上的排队时间与改造前相同，只多一次分区表插入。

## 版本协议与存储

版本就是平台 working-tree 的交换记录（`CommitExchangeRecord`，ADMIN-US-221）：上传、另存分叉与下发传的都是它的 JSON 形态（`serializeCommitExchangeRecord()` 的输出，`createdAt` 是 ISO 串），服务端存的也是它，221-B 的客户端换成平台 working-tree 时不需要再改服务端协议或已存数据。

```ts
{ commitId, parentIds, kind, message, authorId, createdAt, contentFingerprint,
  units: [{ unitId, transactionId, namespace, entity, entityId, operation, patch, inversePatch, origin }] }
```

- **形状与指纹只用平台函数**（`@aiao/rx-plugin-working-tree/exchange`：纯函数，不加载实体与运行时，Node 与 Deno 都能跑；Edge 产物经包的 dist 把它打进去）。命令输入逐条经 `parseCommitExchangeRecord()` 严格解析，整批经 `checkCommitExchangeBatch()` 判形状——父先于子、最后一个是新头、都是新头的祖先，父的个数、作者与单元个数合种类，单元九列与两份补丁按操作的有无（插入只有 `patch`，删除只有 `inversePatch`，修改两份都有）；每个版本的内容指纹经 `computeCommitExchangeRecordFingerprint()` 复算，不一致以 `invalid`（「版本指纹与内容不一致」）拒绝整批。平台报的毛病映射到稳定的错误码与中英两份文案（`src/commit.ts`），`details.problem` 原样带上平台的枚举：`empty_batch` 为「一次推送需要 1～100 个版本」，`invalid_parents` / `not_topological` / `unreachable_from_head` 为「版本的父链不连续」，`invalid_unit` 为「变更格式错误」，其余（含 JSON 解析的毛病，另带 `path` 与 `commitId`）为「请求字段不合法」。客户端形成版本、服务端合成合并版本与根版本都经 `withFingerprint()` 调平台函数，产品不再有自己的指纹算法。
- **产品规则**（`server/team-rules.ts` 的 `acceptedChain()`，阶段 C 起由平台扩展点的 `beforeUpload` 经 `team-extension.ts` 的 `uploadChainRules()` 调用）：分支上的版本必须是 `normal`；第一个新版本的唯一父是分支头（另存分叉是分叉起点），之后每个接上前一个，否则以 `ancestry`（「版本的父链不连续」）拒绝；新版本的作者必须是当前用户；同一个版本 ID 重传时指纹一致即幂等（已有祖先不重复写入），指纹不一致（内容或作者变了）以 `idempotency` 拒绝，属于别的分支以 `ancestry` 拒绝；起点沿第一父链碰到已经压缩合并进主干的版本（原分支合并之后另存出的分支）以 `ancestry` 拒绝并写明出路（「更新分支」或把修改搬到从主干开的新分支，D-45 第 1 项）。版本 ID、父、作者与单元 ID 用标识字符集（1～128 个字母、数字、下划线或连字符，UUID 都在其中），命名空间与实体是安全标识，消息不超过 10000 字，`createdAt` 是 PostgreSQL 存得下的时刻。合并版本与根版本只由服务端生成。
- **单元能应用到父内容**（`applyVerified`，`src/changes.ts`）：单元的命名空间、实体与字段先按工作台当前清单核对（`assertChangesFit`）；插入的记录原来不存在；修改与删除的记录原来存在、实体相同，修改的 `inversePatch` 里的每个业务字段与原值相同、只出现在 `patch` 里的业务字段原来为空，删除的 `inversePatch` 与原来的整行在两边出现过的每个业务字段上取值相同。核对按落库形态解读（见下）：记录里没有的字段按 NULL 读，系统字段不比。任一项不符整批以 `invalid`（「版本内容与其父版本不一致」）拒绝，什么都不写。父内容只按新版本改动到的记录推导：共同起点时的主干记录加上分支在共同起点之后对这些记录的变更，成本与分支分叉以来的改动有关，与历史长度无关。

**主干的根**：初始化在同一个事务里经平台写下一个 `baseline` 版本（`rx_team.commits`）——没有父、没有作者、没有单元，指纹由平台函数计算——主干引用 `shared` 的初值就是它，工作台行带上它（`admin_workspaces.root`），重复初始化不再写。分支从根或之后的合并版本起步，版本图里不再有「没有父」的分支版本；还没有合并时头等于根，界面按「空」「空分支」显示，根的内容是空记录表。第二台设备第一次导入主干时，链就从这个根开始。

**合并版本**（平台的压缩合并，根 US-336，ADMIN-US-275 的形状）：`kind: 'normal'`，`parentIds` 是 `[T]`（事务内读到的主干头 T），不以分支头为父，分支上的版本因此不进入主干的祖先链，在 `rx_team.trunk_commits` 里记作压进这个合并的序号（`squashed`），经变更请求追溯；作者字段（`authorId`）是合并人，消息由扩展钩子 `mergeMessage` 给出 `Merge <变更请求标题>`，`createdAt` 是合并时刻；单元是合并结果相对 T 的变更，按分支上第一次写下的先后排（平台后续 P5），各有单元标识，多于一个单元时共用一个事务标识（与阶段 C 之前的写法差在这两处，写明在 ADMIN-US-290）；内容指纹由 `computeCommitExchangeRecordFingerprint()` 计算。合并版本另记它依据的合并预览（`rx_team.trunk_commits.candidate_id`，不进交换记录与指纹），服务端与界面按它认出主干上的合并版本：「主干上的版本」是种类不是 `normal`、或带合并预览标识的版本（`derive.ts` 的 `onTrunk()`，SQL 走图同一判定）。平台要求 `normal` 版本至少一个单元，合并结果没有改动时合并以 `empty` 拒绝，变更请求可以关闭。双父形状的合并版本（`kind: 'merge'`、`parentIds` 是 `[T, S]`）读面同样成立：带进主干的分支版本是它的侧枝，下发时随它一起下发。内容推导只沿第一父走：任意版本的内容是根加上第一父链上各版本的单元。

**落库形态**（单元与记录里的取值）：单元是写下它的那台设备的落库形态，服务端原样保存、原样下发，内容指纹覆盖的就是这一份，检查与推导只解读、不归一化。221-B 起团队分支的版本来自平台 working-tree 在 sqlite-wasm 上的捕获，它的形态由代码确定：

| 清单类型                         | SQLite 列（`aiaoRxColumnTypeToSqliteType`） | 补丁里的取值                                                                                                                                           |
| -------------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 文本、枚举、UUID、单值关联外键列 | TEXT                                        | 字符串原样；写入时空串转成 NULL（`transformValueJsToSqlite`）                                                                                          |
| 数字 / 整数                      | REAL / INTEGER                              | JSON 数字                                                                                                                                              |
| 布尔                             | INTEGER                                     | `0` / `1`（变更日志触发器 `CASE WHEN col = 1 THEN 1 ELSE 0 END`），NULL 保持 null                                                                      |
| 日期（`PropertyType.date`）      | TEXT                                        | `Date.toISOString()` 的串，例如 `2026-03-01T00:00:00.000Z`；模型驱动表单的日期输入框（`YYYY-MM-DD`）经 rx-model 的 `parseDate()` 写成 UTC 零点的这种串 |

代码位置：列类型与写入转换在 `packages/rx-adapter-sqlite-core/src/sqlite-core.utils.ts`，变更日志触发器在 `packages/rx-adapter-sqlite-core/src/table/trigger_sql.ts`（补丁取列的原值，布尔与 JSON 列另有表达式，主键不进补丁、单元的 `entityId` 就是它；插入的 `patch` 是整行，含为 NULL 的列；修改只带变化了的列；删除的 `inversePatch` 是整行），日期解析在 `packages/rx-model/src/entity-value.utils.ts`；working-tree 的捕获把变更日志的补丁原样放进单元，不剔除簿记字段（`ENTITY_BOOKKEEPING_FIELDS`，`packages/rx/src/entity/entity-bookkeeping.ts`），导入时修改不回写簿记字段（`packages/rx-plugin-working-tree/src/working-tree/projection-actions.ts`）。协作据此这样解读：

- 日期：检查接受以真实存在的 `YYYY-MM-DD` 开头、能解析的串（`decodeDate`），平台的 ISO 串与此前的纯日期都通过；模型驱动表单的日期输入框写成 `YYYY-MM-DDT00:00:00.000Z`，只读面板显示时取日期部分（`client/labels.ts`）。
- 布尔：检查把 `0` / `1` 解码成假 / 真（`decodeBoolean`，`src/checks.ts`），`true` / `false` 照常通过；取值原样保存。
- 缺失与 NULL：设备上每一列都在，没写过的可空列就是 NULL；服务端记录里没有这个键（经命令直接写入的版本没带它、清单后来才加了它）与 NULL 是同一个值，前像核对按此比较（`storedValue`）。
- 系统字段（清单里 `source: 'system'` 的非主键字段，资产实体是 `createdAt`、`updatedAt`、`createdBy`、`updatedBy`）：允许出现在单元与记录里，原样保存与下发；不检查、不进键索引、不参与前像核对，三方合并里从不冲突——来源改过就取来源的，否则取目标的（`mergeRecords`）。记录级的「两边相同」也只看业务字段。

存储（ADMIN-US-290 阶段 C 起）：主干记录、版本、引用、变更请求、合并预览、审核与工作台的规则和数据模式都在平台的 `rx_team`（`rx_team` SQL `01`～`07` 由安装步骤逐个文件装在产品迁移之前，见「运行方式」），上传、变更请求的生命周期、合并、自动合并与主干保护由 `@aiao/rx-plugin-team/server` 的引擎经平台的命令入口执行，一条命令一个事务（`server/team-database.ts`：一次往返开事务并设时限，并发冲突整笔重试）；数据模式只由部署登记（`server/schema-deploy.ts`）。Admin 的规则经平台扩展点在同一事务里生效：常设扩展 `team-extension.ts` 在平台取好锁之后跑 Admin 的守卫（`team-guards.ts`），再在平台那一步之后写附表、讨论、通知、审计与失效通知（`team-side-data.ts`、`team-history.ts`、`team-finish.ts`），规则本身在 `team-rules.ts`。浏览器与脚本先把 Admin 的命令翻译成平台的请求，再把平台的结果与拒绝换回 Admin 的（`src/team-commands/`）。Admin 在平台上缺的列放在新基线 `202612200290_team_storage.sql` 的附表里，读平台存储的只读投影与读取函数也只在那里定义一次（列与签名不变）。授权快照、审计归档、邀请预览与配额等几份是 `@aiao/supabase-sql` 模板按 Admin 参数生成的，不要手改：参数在 `src/server/sql-templates.ts`，改完运行 `pnpm nx run rx-collaboration:generate-sql`，`sql-templates.spec.ts` 核对生成物与参数一致；`pnpm nx run rx-collaboration:sql-templates-parity` 比对生成物与手写原文装出来的目录（US-915 AC#6）。迁移全部幂等，每次部署整套重跑；阶段 C 之前装的库以起点 `pre-team-storage` 拒绝，从空库重建（D-31、D-42 第 4 项）。

| 表                                                                           | 内容                                                                                                                                                              | 写入方式                                       |
| ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `rx_team.workbenches`                                                        | 平台的工作台：主干名、数据模式清单（Admin 清单的翻译，`blankText: 'empty'`）与规则（审批阶段、保留批准、压缩合并）                                                | 初始化、平台的主干保护与数据模式命令           |
| `rx_team.commits` / `commit_changes` / `trunk_commits`                       | 完整的交换记录与单元；主干第一父链上的合并版本的主干序号与合并预览标识，压缩进去的分支版本记在合并的序号下                                                        | 只追加（平台的上传与合并、Admin 的另存与接替） |
| `rx_team.refs`                                                               | 主干（`shared`）与各分支（`tasks/<ID>`）的头及修订号；压缩合并过的来源引用记 `squashed_by`                                                                        | 平台的存储接口 `writeRef()`                    |
| `rx_team.records`                                                            | 主干头的记录，每条记录一行（Admin 的记录标识就是 `entity_id`）；应用可以挂自己的触发器                                                                            | 只经合并事务                                   |
| `rx_team.pulls` / `candidates` / `reviews`                                   | 变更请求、合并预览与审核记录                                                                                                                                      | 平台的变更请求命令                             |
| `rx_team.members` / `invitations`                                            | 成员（六项权限与权限代次）与邀请（令牌只存摘要）；`admin_private.memberships` 是它上面的兼容视图                                                                  | 平台的成员与邀请 RPC                           |
| `rx_team.commit_operations` / `pull_operations`                              | 平台命令的幂等回执，推送与变更请求、主干保护各一张，保留 30 天                                                                                                    | 平台的命令                                     |
| `admin_private.workspaces`                                                   | 精简的工作台行：名称、初始化归属与配额覆盖值；外键指向 `rx_team.teams` 与 `rx_team.workbenches`                                                                   | 初始化与部署命令                               |
| `admin_private.pull_meta` / `candidate_meta` / `review_meta` / `schema_meta` | 附表：变更请求的 Admin 修订号、当前预览与订阅者；预览的 Admin 形状（选择、冲突、检查、变更与覆盖标注）；审核的 Admin 标识、来源头、修订号与阶段；Admin 清单的描述 | 常设扩展的 `afterCommand`、Admin 专属命令      |
| `admin_private.member_usage`                                                 | 成员在工作台上的分支用量（版本数与字节数，配额口径）                                                                                                              | 按上限条件累加                                 |
| `admin_private.tasks` / `task_states` / `task_comparisons`                   | 分支登记、状态（所有者、归档、移交、接替与版本作者）与接替的比对                                                                                                  | Admin 专属命令                                 |
| `admin_private.threads` / `comments` / `notifications`                       | 讨论线程与定位；评论；按接收者的站内通知与已读标记                                                                                                                | 讨论命令；通知只追加加已读标记                 |
| `admin_private.operations`                                                   | Admin 专属命令与部署登记数据模式的幂等回执：操作者、请求指纹、结果与时间，保留 30 天（边界与平台相同）                                                            | 命令事务，过期按批清理                         |
| `public.admin_changes`                                                       | 逐记录变更日志（合并前后的整行），合并改动只由它承载                                                                                                              | 常设扩展在合并事务里写                         |
| `public.admin_audit` / `admin_private.audit_archive`                         | 审计事件的热表与归档                                                                                                                                              | 命令事务；归档只把旧事件移出                   |
| `public.admin_workspace_versions`                                            | 修订号行：全局修订号与审计条数；加一与失效通知广播在同一条语句里                                                                                                  | 每个写事务的最后一步                           |

客户端的主干头取自投影 `admin_workspaces` 的 `head` 列；主干记录在 `public` 里没有 Admin 自己的表或视图，经读取函数 `admin_shared_records()` 读，它在同一条语句里交回主干头，与客户端所认的头不同就按版本已变化处理；下载版本经平台的 `rx_team_commit_page()`。平台的分支头投影 `rx_team_refs` 客户端只在推送要登记分支时读一次（`reader.ts` 的 `refHead()`）：据此判断分支的引用在平台上建出没有。

锁顺序（Admin 专属命令在 `server/scope.ts`，平台命令由平台的引擎取锁；ADMIN-US-290 阶段 C 起两边的先后相同，锁住的成员行不同）：平台的 `rx_team.teams` 行（`FOR NO KEY UPDATE`，平台的变更请求命令与成员命令都先锁它）→ 命令涉及的成员行（平台的 `rx_team.pull_members()`，`FOR SHARE`，按用户标识排序；Admin 专属命令只锁调用者，以及移交的接收方、讨论里被提及的人；平台命令锁调用者，另锁的几种见下）→ 变更请求行（`FOR NO KEY UPDATE`，按 ID 升序）→ 引用（平台的事务级咨询锁，按引用名排序：登记、另存与接替出的新分支排他锁住名字，改名、归档、恢复、删除、移交与接替排他锁住分支引用、与同一分支的推送串行；另存、接替与锚定到记录的讨论对主干 `shared` 取同一个键上的共享锁，读主干内容期间合并不能推进）→ `pull_meta` 行（订阅只锁它）→ Admin 其余的行 → 修订号行（与广播同一条语句）。分支登记、另存、改名、讨论、订阅与通知不锁 `rx_team.teams` 行；归档、恢复、删除、移交与接替先锁它，与建变更请求、送审、合并串行。治理行与阶段 M 的 `lock_members()`（共享锁全部成员行）不在了：调整一名成员的权限只等锁了那名成员的命令与锁着 `rx_team.teams` 行的命令，别的成员的 Admin 专属命令与它只在修订号行上排队。上传、送审、合并等平台命令由平台的引擎取前几项锁，调用者之外还共享锁三种成员行：审核与合并（含一键合并、批准并合并与自动合并）锁给这条变更请求留过审核记录的人，改主干保护锁规则各阶段指定的审核人，批准一条开着自动合并的变更请求时锁开启它的人；第一种与第三种在锁住变更请求行之后才取。调整一名审核者的权限因此也要等这些在途的命令，不只等他自己的命令。常设扩展在 `afterCommand` 之前的钩子只读、不写：合并时算退回修改与必须处理的讨论，经平台的同一个 `rx_team.pull_members()` 再共享锁这条分支与来源链上各条变更请求的审核者；这些变更请求里只有正在合并的那一条由平台锁着，其余几条连同它们的审核与讨论都不加锁地读。平台那一步之后（`afterCommand`）再写 `pull_meta` 与 Admin 的行，修订号行仍在最后。新建变更请求的命令（单独创建、送审、一键合并）在平台那一步与写 `pull_meta` 之间还共享锁来源分支的引用：平台只在合并那一步锁它，建变更请求与生成预览时读分支头不加锁，单独创建与送审因此在这里等同一条分支上在途的推送落地，分支头动过即整笔重来（送审带着旧的分支头，重来之后以 `stale` 被拒）；后到的推送同样等在这把锁上，等到后分支上多了一条变更请求，也整笔重来，审核中的那一条当场重算预览。把已有的变更请求改为审核中不取这把锁：同一条分支上的推送等在它的 `pull_meta` 上，取到之后状态变了同样整笔重来。所有读取都在取得锁之后另发语句（READ COMMITTED 隔离下每条语句取新快照），因此必然看到在此之前落地的撤权；回执同样在取锁之后读，并发的同一请求排在同一把锁后面、读到先到的那一条的回执。修订号放在修订号行，作为每个写事务落地前的最后一条语句：写事务之间只在这一步排队，持锁时间只覆盖事务落地本身，其余步骤按各自涉及的行并行。修订号行的修订号按落地顺序递增，随失效通知广播（见「实时」）。死锁、序列化失败与并发插入同一主键（平台在保存点里执行的一步把它们换成带 SQLSTATE 的 `unavailable`，同样算）整体重试（最多 4 次），第二次就按对方已落地的结果裁决。分支状态按状态修订号比较交换，落空报 `stale`。

Admin 引擎仍是纯函数，只跑 16 种 Admin 专属命令（分支登记、另存、接替、改名、归档、恢复、删除、移交与答复、讨论、订阅与通知）：仓储先按命令加载并锁定它涉及的行，拼成只含这些行的局部工作台状态（`scope.ts`，加载器 `pg-workspace.ts` 读平台的工作台、变更请求、合并预览与审核连同附表，经 `team-rules.ts` 的同一份翻译换成引擎读的形状），让引擎做授权与状态校验并声明所需版本数据（`plan`），按声明预加载（`content.ts`，读平台的版本与主干记录），再把数据交给引擎裁决，最后把局部状态的差异（`state-changes.ts`）写回，全部在同一个事务里；写回只写 Admin 自己的行与附表，平台的行（新分支的引用、另存与接替的版本、接替时改指的变更请求）只经平台的存储接口写。平台命令不经 Admin 引擎：平台的拒绝在客户端经封闭表（`src/team-commands/errors.ts`）换成 Admin 的错误码与文案，接替过的分支的覆盖标注与重新打开的讨论由常设扩展在平台那一步之后算出并写下（`server/team-history.ts`）。内容由变更推导，成本只与所问内容有关：

- 上传：版本链核对（`acceptedChain()`）只按命令里的版本 ID 查一次已存在的版本（指纹相等与归属校验），父内容只按新版本改动到的记录推导：主干头的内容按共同起点之后的合并倒回去，再接上分支自己的版本。
- 合并：平台按合并预览生成时的合并基做三方合并，只读合并基以来任一侧改动过的记录，检查按清单定向进行；Admin 形状的检查（`checks.ts`）由常设扩展在生成合并预览与合并时补上（`ext:checks`，见下文「扩展检查」），合并在同一事务里推进主干引用、改主干记录、写变更日志与目录。
- 返回的记录表按记录标识排序，冲突按记录与字段标识排序，结果只取决于内容。

## 团队分支：工作台库与 working-tree

团队分支上的修改落在平台 working-tree 上（ADMIN-US-221）：编辑、保存、形成版本、放弃、恢复、另存与跨设备续作都用平台的 API，协作包只负责与服务端交换版本和界面状态。代码在 `src/client/team-database.ts`（工作台库的打开与约定）、`team-tasks.ts`（本机动作）、`task-ledger.ts`（本机分支账本）；分支状态与动作在分支菜单里（`branch-chip.ts`、`branch-context.ts` 的上下文与落后说明、`fork-dialog.ts` 的另存为新分支），实体页上方只在需要时标出未保存的输入与历史恢复（`entity-notes.ts`，D-28）。

- **工作台库**：应用经 `mountCollaboration` 的 `createTeamDatabase` 提供工厂，按「用户 × 工作台」（`userId` × `teamId` × `appId`）与本机库身份返回一个尚未初始化的 AiaoRX：配置一律用 `teamDatabaseOptions(前缀, 作用域, 身份, 业务实体, 本地适配器名)` 生成（应用实体的克隆、`context.userId` 是真实用户、`identity` 原样设成交给它的身份、库级作用域、`SyncType.None` 且实体显式只存本地、远端是授权来源），工厂再装 history 插件、登记与本机数据库相同的 sqlite-wasm `vfs: 'idb'`。身份由协作包从全局会话取（`AuthSession.databaseIdentity()`：Supabase 项目 URL 的 origin 加账号 id，与 `rx-adapter-supabase` 的 `callerIdentity()` 同一口径），库按它绑定，换了账号就打不开别人的工作台库（ADMIN-US-222、平台 US-035）；会话已经不是作用域里的用户时按会话失效处理。库名用 `teamDatabaseName(前缀, 作用域)`：前缀加作用域的 80 位散列。不把三项原样拼进库名，是因为 sqlite-wasm 的 IndexedDB 文件系统路径上限 64 字节（`mxPathname`，回滚日志文件名 `<库名>@0_1.sqlite.db-journal` 要放得下，库名至多 41 个字符），而且带冒号的库名会被当成 URL 协议。协作包在连接前装上 working-tree 插件并 `enableIfEmpty()`（`enable()` 是库级、不可逆的开关，所以工作台库与本机数据库分库）；第一次打开分支时打开工作台库，退出、锁定时先卸载编辑界面再关库，库里的数据保留。工厂交回的库不合约定（见 `TeamDatabaseFactory`）时打开报 `configuration`。
- **授权**（ADMIN-US-224）：工作台库整库属于一个工作台（`teamId` × `appId`）——`AiaoRxOptions.access.scope` 是 `teamAccessScope(作用域)`（`team:<团队 ID>:app:<应用 ID>`），克隆的实体取库级作用域（平台 US-039）、增删改要 `edit`，本机数据库注册的原类照旧没有规则（`cloneEntityClasses()` 的 `access` / `permissions` 选项）。授权快照来自平台标准链路：协作包以全局会话的同一个 Supabase 客户端登记 `AiaoRxAdapterSupabase`（`TEAM_GRANTS_ADAPTER`），实体都只存本地，适配器因此只接身份与授权（平台 US-238：只调 `rx_caller_grants()`，不做日志表自检、不订阅变更频道；服务端按安装清单装了平台的日志 SQL，工作台库的实体仍只存本地，ADMIN-US-281 AC#7）；身份经过联网确认时打开工作台库就连上它、读一次快照，快照随库落盘，离线重开沿用上次在线取到的那份，从没取到过时写入口全关（授权未知）。成员有变化的失效通知到达、整页重读之后，控制器先重读快照、再检查编辑权限：降权时三端 `EntityList` 先随快照变成只读，分支随后按现有规则锁定（D-10 第 3 条）。协作界面里按当前用户权限显隐的入口（本人的分支列表、没有分支时的提示、建变更请求、从历史版本恢复）在工作台库已打开时读这份快照（`controller.permits()`），工作台库没打开时按在线读到的成员列表；成员与权限分区仍按成员列表。本机判定只是快速失败，服务端的 `authorize()` 照旧裁决每条命令。
- **本机分支**：`main` 是主干的镜像，只经 `importCommits()` 推进，用户不在上面编辑；每个分支在 working-tree 里是一条本机分支（`task/<分支 ID>/<随机后缀>`），从分支的共同起点（`main` 上的主干版本）`createBranchFromCommit()` 建出，再导入分支在服务端已有的版本——第二台设备上的版本 ID、父链与作者因此与服务端一致（ADMIN-US-206 AC#2），工作树是干净的，导入的版本不会被记成拉取者的版本。打开分支就是切到它的本机分支；同一个工作台库同一时刻只编辑一个分支。
- **下发**：经平台的版本交换下载（`TeamCommitClient.download()`，适配在 `src/client/commit-download.ts`），一页一页读：主干从本机主干头、分支从云端已确认的头之后读，`more` 时从这一页的头接着读，每一页原样交给 `importCommits()`；第一次导入从服务端的根开始，换掉本机启用时写下的基线。已知版本不在云端那条分支的第一父链上（`ancestry`）时按本机副本需要重新载入处理，不改从头下载；读不到时与其余读取同一口径（会话失效、暂不可用）。主干的页带出的压缩合并给拉取结果里的版本说明用，据它写「合并：〈标题〉」（ADMIN-US-275）。
- **状态**：未保存是表单里还没点「保存」的输入，属于应用的编辑界面；修改是工作树里的条目（`status().entryCount`）；未推送的版本是远端头之后的本机版本；三者都没有即已推送。分支视图把后三种分开显示，并列出共同起点之后的本机版本（ID、作者、第一父、是否已推送）。工作台库的每次本地写入都会触发一次分支状态重读（工作树没有变更流）。
- **未保存的输入**（ADMIN-US-205 AC#5）：应用把模型驱动 `EntityList` 交出的未保存状态（React `onDirtyChange`、Angular `dirtyChange`、Vue `dirty-change`）转给 `renderEditor` 上下文里的 `reportDirty`。有的时候分支视图在三种状态之外另起一行「有未保存的输入」；窗口上注册 `beforeunload`，关闭、刷新或跳走之前浏览器先问一句，没有了就撤下（`src/client/unsaved-input.ts`）；控制器拦下会卸载编辑界面或改写分支的动作——推送、另存、拉取、放弃修改、打开或新建分支、恢复、重放上次请求与退出——提示先在编辑界面里保存或取消（输入在应用的对话框里，协作包没法替用户保存）。会话失效引起的锁定拦不住（安全优先）：编辑界面随之卸载，面板说明其中还没保存的输入已丢弃。只认当前打开着的编辑界面的报告，卸载时列表补报的 `false` 与迟到的报告都不再算数。
- **推送**：工作树有条目时先 `commit()`（作者是当前用户，消息是分支名），再按批上传远端头之后的本机版本（每批至多 100 个、请求不超过 4 MiB，与服务端的上限是同一个常量）。待确认的上传记进本机分支账本（`localStorage` 里每个用户一个键，只有幂等键、远端头与这批的最后一个版本等元数据，没有任何记录取值），重试交出同一个幂等键与同一批版本。离线时推送停用并写明原因：不存成版本、不排队，联网后也不自动推送，由用户再点一次（ADMIN-US-252，D-15）。服务端报分叉时提示另存为新分支：`fork` 命令带上远端头之后的本机版本，新分支在本机从原分支的本机分支头另起一条本机分支；原分支之后「拉取」时从远端头另起一条本机分支再导入（平台不改写历史，原来的本机分支留作新分支的来源）。刷新页面之后才确认的另存（按原幂等键重放、回执已接受）同样落地：先按联网验证打开原分支（新会话里它还没解锁），再从它的本机分支头另起新分支的本机分支；本机账本里已经没有原分支时不在本机落地，新分支打开时按服务端的版本导入。
- **放弃与恢复**：放弃修改是 `discard()`，业务表逐行退回分支头（US-320），列表与表单随即读到分支头的数据。从历史版本恢复是从当前主干头新建分支，在它的本机分支上 `restore()` 到所选的主干版本，差异成为修改，之后照常推送、审核与合并；主干头与历史都不动。平台的拒绝成因（侧枝上的版本 `side_branch_target`、不可达、工作树不干净等）映射到协作词条。
- **带着修改重放到新起点**：拉取时搬走修改、另存为新分支等把记录重新写进一条分支的路径，按引用顺序写（被引用的实体在前，`writeOrder()`，ADMIN-US-273），经捕获进入工作树；不形成版本、不上传。
- **离线**：工作台库、本机版本与授权快照都在 IndexedDB 里，刷新后仍在；退出账号锁定账本里该用户的全部分支（工作台库保留），离线冷启动只解锁联网验证过、未锁定的分支，打开时不连授权来源（离线冷启动沿用的会话令牌可能已过期，核对出来的是匿名身份）。打开分支（工作台库懒加载 sqlite-wasm）之后，离线外壳把新加载的资源再缓存一次。
  - **离线开工**（ADMIN-US-252）：离线时保存即有分支、新建分支（起点是此设备上次拉取到的主干）与在此设备已有的分支之间切换都只在本机，不发云端请求；离线新建、从没联网的分支在本机记录里与其他分支一样解锁与锁定。芯片下拉写明当前离线、各分支的状态是上次联网时的值：每次在线读到工作台快照时，我名下云端分支的标识、名称与状态记进本机记录（`admin-collaboration-remote-branches-v1:[用户,团队,应用]`），离线时照此列出，此设备没有取回的保留、停用并写明需要联网。推送、拉取与其他云端入口按 `offline` 停用，不存版本、不排队。
  - **恢复联网**：以云端确认为准——浏览器报告在线只触发一次重连，会话层刷新成功、工作台快照读到之后状态标识才写在线；连着局域网却不通外网时仍是离线，内核每隔 2 秒起、逐次翻倍、至多 15 秒再试一次。从离线回来、当前分支有未推送的修改且有编辑权时，顶栏推送与拉取按钮下方出一条联网提示（`sync-reconnect`）：写明当前分支有几项待推送、有几个新版本待拉取，「拉取」（有待拉取的版本时）排在「推送」之前，推送打开确认条；不自动推送、不自动拉取、不计一轮。又断网时提示不显示，没关闭的那一条在下次联网时回来、只更新数字；关闭按工作台记在本机（`admin-collaboration-reconnect-v1:[用户,团队,应用]`），同一工作台的其他标签页经 `storage` 事件一并收起，下一次离线到在线才再出；↑N 归零即结束。
  - **不支持降回旧版本**：升级之后写下的本机记录旧版本不认识，降回去时旧版本看不到升级之后的位置与分支。

## 数据模式清单

协作包不含任何实体特定的代码：记录的实体与字段白名单、必填、类型、枚举、数值范围、日期、唯一与关联约束都来自工作台的数据模式清单（`SchemaManifest`）。

- **格式**：`{ schemaVersion, entities }`。`schemaVersion` 是从 1 开始的修订号；`entities` 是应用实体经平台 `describeEntityFields()` 得到的字段描述（`EntityFieldsDescriptor`，`dtoVersion` 1）。服务端与客户端都用 `parseSchemaManifest()`（`src/schema.ts`）严格解析：顶层只认这两个键，字段描述交给平台的 `parseEntityFieldsDescriptor()`；另要求实体名唯一、实体名与字段名是安全标识、单值关联的目标在清单里、记录字段只用协作能承载的类型（文本、枚举、UUID、数字、整数、布尔、日期；数组、键值、JSON 等类型的字段会让整份清单被拒绝）、记录字段与单值关联都不加密（加密字段在修改单元里只有密文，服务端查不了必填与唯一，也合并不了；ADMIN-US-246）。
- **记录字段**：每个实体的普通属性，加上单值关联（1:1、m:1）写在记录里的外键字段（`writeField`，即关联名加 `Id`），按清单顺序；计算属性与 1:m / m:n 关联不进记录。系统字段（创建与修改的时间、创建人、修改人）不算记录字段，不检查、不参与冲突，但浏览器推送的记录都带着它们，原样保存。
- **声明与启动期校验**（ADMIN-US-246）：三端 `entities/workbench-entities.ts` 的注册清单 `ENTITIES` 就是工作台实体的唯一声明，注册即进工作台，工作台副本、清单与侧栏的实体菜单都从它派生。三端在它的导出处、建任何库之前调用 `validateWorkbenchDeclarations()`（`src/space-features.ts`，同时校验 ADMIN-US-242 的所需权限声明）：注册的实体含上述规则放不下的字段（`src/channel-entities.ts` 引用 `schema.ts` 的 `supportedValueTypes`）、加密字段、指向未注册实体的关联或同名实体时抛 `WorkbenchEntityError`，逐条写明实体、字段与原因，不静默降级为只在本机。
- **生成、指纹与门禁**：产品的清单在 `rx-admin-template/schema/collaboration-schema.json`，由 `pnpm nx run rx-admin-template:schema-manifest`（产品根 `scripts/schema-manifest.mjs`）按三端注册清单生成，编号是三端内置的 `WORKBENCH_SCHEMA_VERSION`，三端生成的结果必须逐字相同。旁边的指纹表 `collaboration-schema.lock.json` 只追加，每个编号记内容指纹（`entities` 规范化 JSON 的 SHA-256）与「实体 → 记录字段 → 取值类型」（`src/schema-lock.ts`）。相对最高的编号，少了实体（含换命名空间）、已有实体少了字段或多了不可空、必填的字段、改了取值类型，以及内容变了而编号没提高，生成命令都拒绝并写明原因，不写出清单、不追加指纹；新增实体、给已有实体加可空字段（ADMIN-US-292）与只改约束都放行，但放行不等于升级前就有的本机副本能用，见下一条。后加的字段（实体第一次登记时还没有的）不能声明默认值，不能用在表级的存储约束里（检查、组合唯一、组合外键、排他），之后也不能改成不可空：加字段之前的记录没有这个值，默认值会让各设备各算各的，旧副本的表补不出这些约束，不可空的列让新设备载入历史时写不进加字段之前的记录。补齐数据之后要收紧，用 `required: true`，保留 `nullable: true`。`schema-manifest-check` 门禁与三端一致性用例（`src/app/entities/schema-manifest.spec.ts`）核对同一组规则。
- **门禁放行、旧副本却会出问题的改动**：新设备一切正常，发布前不容易发现，写实体时自己避开。
  - 不要放宽已有字段（枚举加选项、不可空改成可空）。旧副本的表还按原来的约束拒绝新值：在本机保存新值、拉取带新值的版本都会失败，重新载入本机副本之后才恢复。
  - 不要给已有实体加检查、生成列、高级索引（声明了 `method`、`dialects` 或 `expression` 的索引）、条件唯一索引（带 `where`）与区间排他。旧副本打不开，撤掉这条声明再发布一版即可打开；但这期间新建的副本带着这条约束，撤掉之后轮到它们打不开，所以撤掉之前先让这些设备把修改推送上去。
  - 后加的普通唯一索引不影响打开，但旧副本里没有它，在本机拦不住重复的取值。
- **登记**：初始化登记第一个修订号；更高的修订号只由部署登记（ADMIN-US-246，`nx run rx-collaboration:schema-register`，执行者是 `deploy:<发布 ID>`；`schema-dry-run` 先演练），成员的会话发 `schema` 命令一律被拒绝。登记经平台的 `deployTeamSchema()`（`server/schema-deploy.ts`）：平台的工作台存翻译过的清单，`admin_private.schema_meta` 按修订号只追加 Admin 的描述。能登记的变更是新增实体、给已有实体加可空字段与只改约束。门禁拦下的变更不要绕过它去登记：服务端可能会接受，但已有的本机副本升不上去，那些设备上这个实体的记录就改不了、拉取也会失败。新的修订号必须让主干当前的全部记录通过检查，否则以 `checks` 拒绝，`details.checks` 是前 100 条违规明细（实体不在清单里报在 `$record` 上），`details.total` 是总数；登记成功后已有的合并预览随之过期。审计详情不收录清单全文。
- **已有的本机副本**（ADMIN-US-292）：缺的列由 `teamDatabaseOptions()` 带上的一条迁移补（`src/client/added-columns.ts`），在平台自动补列（US-045）与重建触发器之前执行。补出来的列可空、没有默认值，已有记录的新字段为空；没推送的修改、分支与版本历史不动。平台自己也会补可空的列，这条迁移多做两件事：字段后来收紧成必填的，照样补成可空，不会在打开时报错；新字段参与全文搜索（`searchable: true`）时，这张表的索引随之重建。所以应用工厂要用 `teamDatabaseOptions()` 生成配置，不要自己拼 `AiaoRxOptions`。应用自己的迁移里不要用 `addColumn` 或手写 `ALTER TABLE` 补参与全文搜索的字段：它们排在这条迁移之前，列已经在了，索引就不会重建，这台设备的搜索用不了，直到重新载入本机副本。
- **还开着旧应用的标签页**：工作台登记了更高的编号之后，拉取、合并之后的落地、打开此设备上没有的分支与重新载入本机副本都不导入新版本，提示「应用有更新，刷新页面后可用」；这时本机副本保持原样，不会先删再失败。版本里有这个应用没有的实体或字段时，即使编号还没读到也不导入。新应用以可写方式打开过同一份副本之后，旧标签页转为只读（表单里有没保存的输入时等它保存或取消，推送、送审等正在进行时等它做完；这期间删除与撤销已经拒绝），只留推送与「刷新页面」；删除、放弃修改、恢复旧版本、切分支、另存为新分支、撤销与重做都拒绝。旧标签页自己也要是带这条保护的版本：从没有它的安装文件升级时，旧标签页只提示刷新，第一次改数据模式之前请大家先刷新或关掉它们。应用回退到旧版时，用过新版的设备同样只能浏览和推送，直到重新发布新版；工作台登记新编号之前回退不受影响。
- **读取**：只读投影 `admin_schemas` 按修订号返回登记过的清单；客户端按工作台页里的 `schemaVersion` 读取并按修订号缓存，用于只读面板。团队分支的编辑界面与形成版本不读清单：实体与字段来自应用注册在工作台库里的实体元数据。
- **检查**（`src/checks.ts`）：每条记录依次查必填 → 唯一 → 关联 → 取值，同一阶段按清单的字段顺序，记录按标识排序。取值交给平台的 `validateFieldValue()`；记录里的日期是 JSON 文本，先按 `YYYY-MM-DD` 开头、能解析、且是真实存在的日子严格解码成 `Date`，其余取值一律判为无效日期。平台规则标识映射到协作词条（中英两份都在 `messages.ts`），平台的中文固定文案不直接显示：

  | 规则                                   | 文案                                                                                                                           |
  | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
  | 必填（缺失、null、空串或只有空白）     | 文本类「必填文本不能为空」，日期「日期不能为空」，其他「必填项不能为空」                                                       |
  | 唯一                                   | 标题字段（第一个必填文本属性）「名称必须唯一」，其他「取值必须唯一」；一对一关联的外键同样唯一；按记录标识排在第一的持有者不报 |
  | 关联（外键缺失或悬空）                 | 「关联记录不存在」；可空（nullable）且非必填的关联允许为空；删除仍被引用的记录，报错落在引用方                                 |
  | type / number / integer                | 「必须为文本」「必须为布尔值」「必须为数字」「必须为整数」                                                                     |
  | range                                  | 下界为 0 时「必须为非负数」，其余「数值小于允许的最小值」「数值大于允许的最大值」「数值不在允许的刻度上」                      |
  | date / enum                            | 「日期无效」「取值不在允许范围内」                                                                                             |
  | email / phone / url / urlScheme / uuid | 「邮箱格式无效」「电话号码格式无效」「链接格式无效」「链接协议不受支持」「标识格式无效」                                       |

- **定向检查**：主干 T 总是通过检查（合并只接受检查通过的合并预览，登记新清单也要求全部通过），所以只有改动过的记录与受它们牵连的未改动记录可能出错：与改动记录共用唯一键的记录，以及引用了可能消失或换了实体的记录的记录。阶段 C 起这些经平台读出：平台的唯一与引用检查按 `rx_team.records` 的 `fields` 索引查合并结果的视图（声明了类型的唯一值按规范化之后比较，根 US-340），常设扩展的 Admin 检查按同样的键经平台读出共用唯一键的记录、关联指向的记录与引用了不再在的记录的记录，不扫全表。扩展另按标识查新增的记录：Admin 的记录以标识为键，这个标识在主干上已属于另一种实体的记录时，在整条记录（`$record`）上报「记录标识已被主干上另一种实体的记录占用」，排在其余检查之前。推送时按那一刻的主干拦过一次（以 `invalid` 拒绝），两条分支都在第一条合并之前推送的，由后合并的一条的合并预览报出来。
- **一对一关联与几个字段合起来唯一**：本机库给一对一关联的外键建唯一约束，清单里它的 `unique` 却是 false，所以唯一检查另按关联种类判（`schema.ts` 的 `RecordField.unique`）；已登记的清单都带着种类，升级服务端就生效，不必改清单、升编号或跑迁移。翻给平台的清单不标它，合并由 `ext:checks` 拦下。实体上声明的唯一索引（几个字段合起来唯一、带条件的）不在清单里，服务端查不到：两条这样的记录能合并进主干，之后设备拉取或打开主干时写不进本机库，写明是哪种记录的哪几个字段重复。升级之前生成的合并预览存着的「通过」不作数，合并时重算。清单里有一对一关联的工作台，从不查它的版本升级之后，请查一次主干里是不是已经有重复：它不挡以后的合并，但登记下一个编号时会全量检查、整次拒绝。以表的所有者身份查，把实体名与外键字段换成自己的：

  ```sql
  SELECT team_id, app_id, fields ->> 'twinId' AS target, array_agg(entity_id) AS records
    FROM rx_team.records
    WHERE entity = 'Asset' AND fields ->> 'twinId' IS NOT NULL
    GROUP BY 1, 2, 3
    HAVING count(*) > 1;
  ```

- **扩展检查**：特殊业务检查由部署入口注入：`collaborationService(process.env, { engine: { checks } })`（`server/main.ts` 里标出了位置），经常设扩展参与平台事务里的检查，`checks` 是 `RecordCheck`（`checks.ts`）——拿到这次合并改动过的记录（相对 T 的前后整行）与当前清单，返回追加的检查；生成合并预览与合并重新核对时都会执行，结果进合并预览，任一条都让这份合并预览不能批准与合并。合并只被它们拦下时，命令入口的回应在 `details.extension` 里给出 `{ reason: 'ext:checks', details: { count, checks } }`：`count` 是全部几条，`checks` 逐处写明 `recordId`、`field`、`message`，至多前 20 条，过长的文本截短（说明 200 个字符，标识与字段各 128 个）。协作界面按它写出记录显示名与说明；浏览器端捕获的 `CollaborationError` 里，合并变更请求是 `details.count` 与 `details.checks`，一键合并是 `details.checkCount` 与 `details.checks`（每处另带 `entity`、`title`）。合并预览里存的是生成那一刻的完整清单。默认没有。它不参与登记新清单时的全量校验。
- **界面**：团队分支的编辑界面由应用渲染（`mountCollaboration` 的 `renderEditor`）：三端用各自的模型驱动组件（rx-model 的 `EntityList` 与表单）渲染工作台库的实体列表，实体与字段的标签来自实体元数据，协作包不认识任何具体实体（ADMIN-US-221 AC#4）。只读面板（主干数据、版本与合并预览的内容）按清单渲染，标签由宿主应用经 `labels` 提供（中文原文，经协作词条表翻译），不提供时实体显示实体名、字段显示清单里声明的显示名。

## 读取：public 下的只读投影

浏览器不经协作服务读取。迁移 `202611170004_supabase_native.sql` 与 `202612200290_team_storage.sql` 在 public 下建只读投影（视图以所有者身份读私有表，可见条件写在视图里：先看这一行是不是调用者的工作台（`admin_private.caller_can_read()`），再核对调用者（`caller_verified()`），每条语句各至多一次；通知与回执另限本人，邀请另限管理者；`security_barrier` 防止调用方的筛选先于这些条件求值），浏览器经 PostgREST 按工作台（`teamId` 与 `appId`）筛选、按写入顺序分页读取（`src/reader.ts`、`src/read-source.ts`）。只授予 authenticated 的 SELECT；anon 无权，任何写入都被拒；不暴露邀请令牌摘要、请求指纹与初始化密钥；版本的内容指纹不在投影里，只随平台的版本下载交出（导入方要复算核对）。跨工作台、被撤权的读取返回空。

| 投影 / 函数                                                                                            | 内容                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `admin_workspaces`                                                                                     | 本人可读的工作台：名称、数据模式修订号、当前主干保护（修订号与审批阶段）、主干头、修订号、审计总数、主干的根                                                                                                                                                                                                                                                                                                            |
| `admin_members` / `admin_invitations`                                                                  | 有效成员；邀请（只对管理者，无令牌摘要）                                                                                                                                                                                                                                                                                                                                                                                |
| `admin_tasks` / `admin_prs`                                                                            | 分支与分支头；变更请求列表元数据                                                                                                                                                                                                                                                                                                                                                                                        |
| `admin_candidates` / `admin_reviews` / `admin_threads` / `admin_comments`                              | 变更请求详情：合并预览（摘要与相对目标版本的变更）、审核、讨论与评论                                                                                                                                                                                                                                                                                                                                                    |
| `admin_notifications` / `admin_receipts`                                                               | 本人的通知；本人的 Admin 专属命令在保留期内的幂等回执（只有操作 ID 与结果；平台命令的回执向平台的命令入口查）                                                                                                                                                                                                                                                                                                           |
| `admin_commits` / `admin_schemas`                                                                      | 版本元数据（交换记录去掉单元与内容指纹：父、种类、作者、消息、时间，合并版本另带合并预览）；登记过的数据模式清单                                                                                                                                                                                                                                                                                                        |
| `admin_audit_events`、`admin_audit_page()`                                                             | 审计事件：投影把热表 `admin_audit` 与归档表合在一起（先合在一起，成员资格在外面这一层判定），审计游标按它查；分页与最近一窗经读取函数 `admin_audit_page()`（两张表各自带上限地按 `seq` 倒序取再合并，每页读的行数只与页大小有关），归档前后结果相同                                                                                                                                                                     |
| `admin_pr_page()`、`admin_task_page()`、`admin_notice_page()`                                          | 工作台页的三个窗口（ADMIN-US-248 AC#1，迁移 `202612090248_team_page_windows.sql`）：最近的变更请求、某人当前名下的分支、本人的通知；先判定一次成员资格再按 `seq` 倒序带上限地走索引（投影是 security_barrier 视图，排序与上限推不进去），行是紧凑写法（列名同投影，空值与能推出的列不写，`src/rows.ts` 按约定还原）；`admin_pr_page()` 另有可选的作者参数，变更请求页的「我发起的」「全部」两组（ADMIN-US-265）经它分页 |
| `admin_review_inbox()`                                                                                 | 待我审核（ADMIN-US-265）：调用者在工作台里待审核的变更请求标识；有审批阶段时按审核资格、排除名单与最近一次结论，无需审核时为持有合并权的成员列出待合并的；变更请求页的分组、铃铛的筛选与概览的数量读同一份                                                                                                                                                                                                              |
| `admin_commit_path_page()`                                                                             | 按页读的版本链（ADMIN-US-254 AC#1）：从给定版本沿第一父往回取到终点或满一页（1～100 个）为止；浏览器读版本链的唯一入口——版本与合并预览的内容、两个版本的对比与团队分支的查看改动都按页读，单次响应只与页大小有关；不限长度的整段读取函数 `admin_commit_path()` 已在迁移 `202612100254_commit_path_retired.sql` 退役                                                                                                     |
| `rx_team_refs`                                                                                         | 平台的分支头投影（`rx_team` SQL 06）：`shared` 那一行是主干头，其余每条分支一行 `tasks/<分支 ID>`；只给可读成员。主干头取自 `admin_workspaces`、分支头取自 `admin_tasks`，客户端只在推送要登记分支时读它一次；浏览器够得着，所以 `202612200290_team_storage.sql` 给它挂上与 `admin_*` 投影相同的拒写触发器                                                                                                              |
| `admin_audit`、`admin_changes`、`admin_workspace_versions`                                             | 此前已有的公开读取对象（`admin_audit` 只有热表里的审计，归档之后的完整审计读 `admin_audit_events`；它的行级策略与投影同口径，不含升级前写下的订阅与标记通知已读）                                                                                                                                                                                                                                                       |
| `admin_shared_records()`、`admin_commit_lineage()`、`admin_commit_history()`、`admin_commit_changes()` | 读取函数：同一条语句读出主干头与主干记录、沿第一父走版本图、按版本读单元；返回 JSON，不受行数上限截断，不可读时返回 NULL                                                                                                                                                                                                                                                                                                |
| `rx_team_commit_page()`                                                                                | 平台的版本下载（`rx_team` SQL 06、07）：一条分支在某个已知版本之后到分支头的交换记录（见下），不可读时返回 NULL                                                                                                                                                                                                                                                                                                         |

- **工作台页**只读工作台行、成员、邀请、最近 50 个变更请求、本人最近 50 个分支（另带这些变更请求的来源分支与当前有修改的分支）与本人最近 50 条通知（另读未读总数；三个窗口经上面的读取函数），体积与读取耗时不随讨论、审核、通知、版本与已合并的分支和变更请求的条数增长，更早的变更请求、分支与通知各有「加载更早的…」入口。读取先发工作台行，其余部分都不早于其中的修订号。
- **变更请求详情**（合并预览、冲突、检查、审核、讨论与评论，阻塞意见与阶段进度按 `src/approval.ts` 的同一份规则推导）在打开变更请求时才读，失效通知点到它时重读；**审计时间线**在展开时才读最近 50 条，更早的按游标分页；**版本与合并预览的内容**由版本图在浏览器里推导（与服务端同一份 `src/derive.ts`），推导时核对主干头，已变化即按「版本已变化」等下一次刷新。
- **版本下载** `rx_team_commit_page(p_team_id, p_app_id, p_ref, p_after, p_limit)`（平台的 `rx_team` SQL 06、07；浏览器经 `TeamCommitClient.download()` 调用，适配在 `src/client/commit-download.ts`）：`p_ref` 是 `shared`（主干）或 `tasks/<分支 ID>`，`p_after` 是客户端已有的、这条分支第一父链上的最后一个版本，为空时从根开始；返回 `{ head, more, remaining, commits }`，主干的页里有压缩合并时另带 `squashes`（主干上的版本依据的变更请求、合并预览与来源分支）：`head` 是分支此刻的头，`commits` 是这一页的交换记录 JSON，顺序就是平台 `importCommits()` 收的批次——父先于子，最后一个是这一页的头，双父合并版本带进来的侧枝排在它前面；`remaining` 是还要下发的版本数（含本页）。每页 1～100 个版本（默认 100），只在第一父链上的版本处断开，合并版本与它的侧枝不拆开（一组本身超过上限时这一页就是这一组）；`more` 为 true 时以这一页的头作 `p_after` 接着读。`p_after` 不在这条分支的第一父链上时报 `ancestry`，不从头下发；不可读时返回 NULL，不说明分支在不在。集成测试把它的输出原样交给 `checkCommitExchangeBatch()` 并逐个复算指纹（`read-projections.integration.spec.ts`），三端浏览器测试经 PostgREST 再验一次（全栈用例 `e2e/collaboration.spec.ts`）。主干按主干序号（`rx_team.trunk_commits.mainline_seq`）取「序号大于已知版本」的一页，读取量只与要下发的版本有关，不随主干历史长度增长（`mainline-seq.integration.spec.ts` 在 5 万与 1000 个版本上比对读取块数）。
- **邀请预览** `admin_invitation_preview(p_team_id, p_invitation_id, p_token_hash)`（ADMIN-US-245；ADMIN-US-290 阶段 M 起按 `team_id` 查、不分应用，读平台的邀请表，浏览器经 `CollaborationReader.invitationPreview(teamId, id, tokenDigest)` 调用，令牌摘要由浏览器的 WebCrypto 求出，明文令牌不进请求地址）：受邀人还不是成员时落地卡片的数据。先核对身份（令牌摘要与已验证的登录邮箱都匹配，写法与 `rx_caller_grants` 相同），不满足返回 NULL、不抛错；满足时返回 `joinable`（工作台名、邀请人、权限、有效期）、`member`（调用者已是有效成员，带当前权限与邀请授予的权限），或只有状态的 `expired`、`declined`、`voided`（已撤销、邀请人已失权、已被使用而调用者已不是成员，三者不区分）。判定顺序与接受邀请一致（状态、有效期、邀请人当下的授权）；SECURITY DEFINER，只授予 authenticated。
- PostgREST 的 `max-rows` 不得小于 500（Supabase 默认 1000）：读取按 500 行一页，不足一页即认为读完。
- 读取全部不加锁、不写库：投影与读取函数都是 STABLE 的只读查询。PostgREST 或 Realtime 暂不可用时，已解锁的分支照常本地编辑与排队，推送在读取失败时停止并提示，不伪报成功；恢复后按修订号补齐。

Admin 的命令入口只有 `GET /config`（公开配置）、`GET /health`（健康检查，见下文「健康检查与错误监控」）与 `POST /workspaces/:teamId/:appId/commands`（Admin 专属命令）；此前的摘要、记录、版本、合并预览、历史、审计、数据模式与回执读接口都已删除。同一个地址的 `/teams/:teamId/apps/:appId` 之下是平台的命令入口（ADMIN-US-290 阶段 E2）：推送是 `commits`，变更请求的命令在 `pulls` 之下，主干保护是 `workbench/policy`，回执是 `receipts/commits/:operationId` 与 `receipts/pulls/:operationId`。两侧由 `server/composite-handler.ts` 按路径分发。常设扩展只收带 Admin 信息（`meta.admin`）的命令：缺了它的请求，以及 Admin 没有的平台命令（单独改标题、改状态与改指来源的 `edit`、`draft`、`close`、`reopen`、`retarget`）一律被拒绝。

### 健康检查与错误监控

两个入口都有 `GET /health`（不要求令牌，`server/health.ts`）：并行探测数据库（以命令入口自己的连接池、专用角色读一行工作台行，连通、认证与授权都在其中）与 Auth（带公开 key 访问 `<SUPABASE_URL>/auth/v1/health`），每项 3 秒时限；全部可用回 200，任一不可用回 503。响应是 `{ status, entry, release, checks: { database, auth } }`，每项只有状态、耗时与可公开的原因（`timeout` / `error` / `status`，以及 SQLSTATE、系统错误码或 HTTP 状态），不带连接串、密钥、令牌或错误原文。

未处理错误（请求处理中抛出的非业务错误，回 500 `internal`）与连接池里空闲连接的错误交给可插拔的上报器（公共包 `@aiao/error-reporting`，装配时可经 `collaborationRuntime(env, entry, { reporter })` 注入）：默认总是写一行 `AIAO_ERROR <JSON>` 到函数日志 / 标准错误，配置了 `ADMIN_ERROR_REPORT_URL` 时另 POST 给收集器（2 秒超时，投递失败只记一行原因）。报告只带时刻、入口、发布标识、来源、请求的方法与路径（不含查询串、请求头与请求体）、命令的操作 ID、错误名、消息、SQLSTATE、详情与堆栈，包装过的错误另带原错误的前四项，全部先脱敏：去掉 JWT、`Bearer` / `Basic` 凭据、Supabase API key、URL 里的口令、`token` / `password` / `secret` / `apikey` / `otp` 等键值、邮箱（含受邀邮箱）、32 位以上的十六进制串与 6～10 位数字（验证码），保留 UUID 标识、SQLSTATE 与堆栈行列号；SQL 文本与绑定参数从不进入报告（脱敏负例在 `packages/error-reporting/src/reporting.spec.ts`）。部署、监控接入与演练见 [部署与运维手册](https://github.com/aiao-io/aiao/blob/1196d0fb/rx-admin-template/deploy/README.md)。

浏览器端的 `CollaborationController` 按需读取并缓存这些内容：版本与合并预览不可变，按 ID 缓存；主干数据按工作台页的 `head` 缓存，`head` 变化即失效；版本历史（`commitHistory`，主干或变更请求的来源分支）按分支与头缓存已读的页，头变化即从第一页重读，`loadEarlierCommits` 读更早的一页；讨论线程的处理历史随工作台修订号失效；同一 ID 的并发读取只发一次请求。即时返回的读取接口（`commitContent`、`candidateContent`、`prDetail`、`sharedRecords`、`commitHistory`、`threadEvents`、`auditEvents`）未命中时返回 `undefined` 并在后台加载，加载完成后派发 `change`，界面先显示「正在加载」占位；打开分支、拉取与另存分叉不读版本内容，而是经平台的版本下载把版本导入工作台库（见「团队分支：工作台库与 working-tree」）；恢复到主干上的旧版本（ADMIN-US-258）是纯本机的：在本机主干头建一条仅在此设备的新分支，经平台 `tree.restore()` 把业务表恢复成目标版本，差异成为未推送的修改，不发云端命令。失败会提示一次，之后不自动重试，下一次刷新或用户操作再试。历史页（`/history`，ADMIN-US-258）按位置列出主干或任一条已登记分支的版本，新的在上、每页 50 个、末尾可加载更早的版本，每行另写改了几条记录（读取函数 `admin_commit_change_counts`）与来自哪条分支（合并预览 → 变更请求 → 分支），可任选两个版本对比净差异（`derive.ts` 的 `versionDiff()`）；变更请求的「版本」页签从新到旧分页列出来源分支的版本；每个版本、合并预览和审计时间线都只在 `<details>` 展开时才生成并加载内容，主干版本展开后另显示它的字段级变更表；尚未打开过的内容离线时不可用。

## 推送拉取内核与顶栏按钮组（ADMIN-US-227）

应用级内核 `defaultSyncWorkbench(base)`（`src/client/sync-workbench.ts`）按接口前缀单例，持有协作控制器的初始化、联网监听与退出拦截；
对外是一份只读快照（键清单 `syncWorkbenchKeys`）加 `push` / `pull` / `toggleCenter` 三个命令。三端同名绑定
`useSyncWorkbench()` / `useSpaceAccess()` 在各应用的 `src/app/shell/sync-workbench.ts`：React 返回快照本身，Angular 每个状态键是
`Signal`，Vue 每个状态键是 `ComputedRef`，命令三端都是普通函数；对称性由测试子入口的 `assertSyncWorkbenchBinding()` /
`assertSpaceAccessBinding()` 与模板的 `rx-admin-template/apps/fullstack-e2e/tests/sync-workbench-bindings.spec.ts` 的源码门禁守住。

外壳只从轻量入口（`@aiao/rx-collaboration/auth`）导入位置信号 `shellLocation`、位置标识 `mountShellLocation` 与按钮组槽位
`mountSyncSlot`：在工作台且首次载入已完成时槽位才动态导入主入口、挂上 `mountSyncGroup`，内核与按钮组的代码不进首屏。顶栏右侧另有两个同类槽位：
`mountPresenceSlot`（在线成员）与 `mountNotificationsSlot`（通知铃铛）。三者在外壳里登记为顶栏部件 `sync` / `presence` / `bell`
（2026-12-10 拍板，D-26 修订），在偏好「顶栏部件」列表里与平台部件一起排序、都不可隐藏，槽位本身不再有显隐开关。

### 替换顶栏按钮组

只经 `useSyncWorkbench()` 取状态与命令，用该端原生组件渲染下表的标识与属性，然后对它跑同一份契约用例（标识与属性、停用标记与原因、
轮次、紧凑形态、键盘可达）。停用的按钮保留焦点（`aria-disabled="true"`，`aria-describedby` 指向原因文本），点击时再看一次
`pushDisabledReason` / `pullDisabledReason`，被拦下不调用命令。

按钮的 `aria-label` 以看得见的文字开头，再带单位写出待推送与待拉取，拉取时待拉取在前。两个徽标都在时整段照写，例如
「拉取 ↓2 ↑3：待拉取 2 个版本，待推送 3 条记录」：单位把两个数隔开之后，语音控制按看到的「拉取 ↓2 ↑3」对不上名称（WCAG 2.5.3）。

### testid 契约

| 标识                                                                   | 元素                                                            | 说明                                                                                                                                                                                |
| ---------------------------------------------------------------------- | --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `workbench-sync-group`                                                 | 按钮组容器，`role="group"`，可访问名称「推送与拉取」            | 带 `data-sync-round`（已结束的轮数）                                                                                                                                                |
| `sync-action`                                                          | 推送与拉取按钮（D-26 起合成一个）                               | `data-action` 按判定取 `pull` / `push` / `check`（先拉取，其次推送，都没有时检查更新；拉取用不了、推送用得了时为 `push`）；停用时 `aria-disabled` 并关联原因                        |
| `sync-pullable-count`、`sync-pushable-count`                           | 按钮上的徽标                                                    | 为 0 或未知时不渲染                                                                                                                                                                 |
| `sync-status`                                                          | 底部状态栏的状态标识（ADMIN-US-249，D-26 随分支芯片改挂状态栏） | 文字按优先级表取：会话已过期 → 离线 → 同步中 → 在线（ADMIN-US-232），其余事实写进读屏描述；会话过期时另带「重新登录」`sync-relogin`，上次检查时间 `sync-checked-at`（ADMIN-US-230） |
| `sync-status-group`、`sync-checked-at`                                 | 状态标识的容器与上次检查时间（ADMIN-US-230）                    | 上次检查时间不常驻（2026-12-10 拍板）：悬停容器时以悬停提示显示；`sync-checked-at` 是读屏文字（`sr-only`），带 `data-checked-at`                                                    |
| `database-connection-status`                                           | 状态栏右侧的数据库连接点，排在状态标识之前                      | `role="img"`，`status-success` / `status-error` 随本机副本是否打开；悬停提示与可访问名称是「数据库已连接」「数据库未连接」（2026-12-10 起从左侧移来）                               |
| `sync-result`                                                          | 每轮的结果提示                                                  | `data-source="sync-round-<轮次>"`，`data-kind` 区分成功与失败；推送或拉取失败、拉取带来新版本时出现（`showsSyncRoundResult()`）                                                     |
| `sync-reconnect`                                                       | 恢复联网后的联网提示（ADMIN-US-252）                            | 不是一轮、不带轮次；`data-pushable`、`data-pullable`，排在 `sync-result` 之后                                                                                                       |
| `sync-reconnect-pull`、`sync-reconnect-push`、`sync-reconnect-dismiss` | 提示上的拉取、推送与关闭                                        | 拉取只在有待拉取的版本时出现、排在推送之前；停用时 `aria-disabled` 并读出原因                                                                                                       |
| `branch-menu-offline`                                                  | 离线时芯片下拉里的说明（ADMIN-US-252）                          | 写明各分支的状态是上次联网时的值；经菜单的 `aria-describedby` 读出；此设备没有取回的分支、此设备上已锁定（退出账号后还没联网重新验证）的分支项 `aria-disabled` 并写明需要联网       |
| `audit-page`                                                           | 审计页（`/audit`，ADMIN-US-259）                                | 侧栏「协作」组的 `space-audit` 进入；不显示事件总数                                                                                                                                 |
| `audit-entry`                                                          | 一条审计（按天分组的 `ol` 里的 `li`）                           | `data-action`（动作名）、`data-category`（六个类别之一，未登记的事件不带）、`data-registered`（未登记为 `false`）、`data-event-id`                                                  |
| `audit-box`、`audit-filters`                                           | 审计页的 Box 与它的表头行（照 GitHub 拉取请求）                 | 表头行左边是类别的快捷切换，右边是类别与操作者两个无边框下拉；离线时两者都停用并写明需要联网                                                                                        |
| `audit-category-tab`                                                   | 类别的快捷切换（链接，「全部」加六个类别）                      | `data-category`（空串是「全部」）、当前的带 `aria-current`；点了与在类别下拉里选它是同一个跳转，操作者的筛选保留                                                                    |
| `audit-day`                                                            | 按天分组的组头（二级标题，命名下面的 `ol`）                     | `data-day` 是本地日期；今天与昨天写「今天」「昨天」，更早的写完整日期；组与组内都是新的在上                                                                                         |
| `audit-entry-badge`、`audit-entry-category`                            | 条目左边按动作着色的徽章、第二行的类别名                        | 徽章是装饰（`aria-hidden`），`data-tone`：`merged` / `success` / `danger` / `info` / `neutral`，`data-icon` 是图标名；未登记的事件没有类别名                                        |
| `audit-entry-actor`、`audit-entry-change`                              | 条目里的操作者、改前与改后                                      | 操作者带 `data-state`：`member` / `departed` / `departed-unknown` / `deploy` / `invitee`；改前与改后写作「改前 → 改后」，没有改前时「改为 改后」                                    |
| `audit-entry-details`                                                  | 条目里的技术详情（`details`，默认收起）                         | 展开才生成：事件标识、操作标识、操作者标识、对象标识、部署运行标识（部署身份才有）与完整时间，不出现 JSON                                                                           |
| `audit-trace-card`、`audit-trace-head`                                 | 合并追溯展开后的卡片与它的页头                                  | 页头是「合并：〈标题〉」、紫色的「已合并」胶囊 `audit-trace-merged` 与一句话（合并人、分支名胶囊 `audit-trace-branch`）；卡片里是九行 `audit-trace-*`                               |
| `audit-trace-open-request`、`audit-trace-open-version`                 | 卡片底部的两个链接（`audit-trace-links`）                       | 打开变更请求（`/pull/<标识>`）、在历史里查看这个主干版本；事件里没有记下的那个不给                                                                                                  |
| `audit-load-more`、`audit-end`                                         | 加载更早的事件、到末尾时「没有更早的事件」                      | 离线时 `audit-load-more` 保留、`aria-disabled`，`data-disabled-reason="offline"`，原因 `audit-load-more-reason`（需要联网）经 `aria-describedby` 读出                               |
| `audit-offline`                                                        | 审计页的离线说明                                                | `data-reason="offline"` 写明已加载条目的读取时间；`data-reason="never-loaded"` 写明查看审计需要联网，不显示列表                                                                     |

之后的故事交付时在这张表里登记各自的标识与属性（登记清单见 ADMIN-US-227 技术笔记「testid 契约」），契约用例随之扩展。

### 「我的修改」页与历史页签的标识（ADMIN-US-276）

照 GitHub Desktop 两栏（D-32）：左栏 `my-changes-sidebar`（上方页签、列表区 `my-changes-sidebar-list`、修改页签底部的推送框 `my-changes-footer`），右栏 `my-changes-detail`。历史并进历史页签之后，`history-page` 是历史页签的左栏，原有的 `history-*` 标识沿用。

页签写在地址的路径里（2026-12-11 用户要求）：`/my-changes` 是修改页签，`/my-changes/history` 是历史页签（路由分区 `history`），要定位的版本写在查询参数 `version` 里（`/my-changes/history?version=<版本>`）；旧地址 `/history?version=…` 换成它。两个页签在外壳页签栏里是同一个「我的修改」页签（外壳的 `tabKey` 选项，协作包的 `spaceTabKey()` 三端共用），点页签回到最近访问的那个地址。两个页签的改动清单（按实体分类的树形或列表）与记录详情是同一份组件（`client/my-changes-list.ts`、`client/my-changes-detail.ts`），同一组标识。

| 标识                                                                                                            | 元素                                                                   | 说明                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| --------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `my-changes-filter`、`my-changes-discard`                                                                       | 修改页签的筛选框与它右边的「放弃修改」                                 | 筛选框重绘不换掉（输入与焦点都在），按记录显示名过滤；「放弃修改」是图标按钮（可访问名称是动作名），只在有还没存成版本的修改时出现；没有修改时整条筛选栏不出现。清单上面没有「N 项修改」表头（`my-changes-count` 已取消），也没有导出的下载按钮——条数看页签、顶栏与侧栏上的徽标，推送按钮上也不写还有几项修改（`my-changes-pushable-count` 已取消；拉取按钮上仍写要拉取几个版本 `my-changes-pullable-count`，2026-12-10、2026-12-11 用户拍板）                                                                   |
| `my-changes-list`、`my-changes-folder`、`my-changes-row`                                                        | 改动清单、实体文件夹与一条记录的行（修改页签与历史页签的版本详情共用） | 树形 `role="tree"`、列表 `role="listbox"`，虚拟滚动、只渲染视口附近的行，行带 `aria-posinset`、选中的带 `aria-selected`；文件夹带 `aria-expanded`；记录行带 `data-record-id`、`data-operation`；历史页签里是这个版本改动的记录，视图切换 `my-changes-view-mode` 同样记在本机                                                                                                                                                                                                                                     |
| `my-changes-view-mode`、`my-changes-hide-same`、`my-changes-hidden-note`                                        | 视图切换、隐藏相同项开关与清单底下的收起说明                           | `data-mode` 取 `tree`、`list`（按钮写的是点了之后的视图；修改页签在筛选栏最后一个，历史页签在改动清单的标题行右边）；隐藏相同项是开关（2026-12-11 用户拍板，原生复选框加 `role="switch"`，文字「隐藏相同项」是它的名称，开着隐藏、关着不隐藏），宽屏时在右栏顶部、与选中记录的名称同一行排在最后（记录全部被收起时这一行仍在），窄屏只有一栏、开关改在筛选栏里排在视图切换之前；历史页签没有它（版本里的记录都有改动）；选择记在 `localStorage` 的 `rx-admin.my-changes.view` 与 `rx-admin.my-changes.hide-same` |
| `my-changes-suggestions`、`my-changes-suggest-pull`、`my-changes-suggest-browse`、`my-changes-suggest-branches` | 没有修改时右栏的建议的下一步                                           | 拉取只在有待拉取的版本时出现，停用时 `aria-disabled` 并读出原因；其余两条进入概览与分支页                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `my-changes-incoming-pull`                                                                                      | 历史页签待拉取一组底部的拉取                                           | 与顶栏同一个判定，停用时 `aria-disabled` 并读出原因                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `history-row`、`my-changes-incoming-row`                                                                        | 历史页签左栏的一行（此设备已有的、待拉取的）                           | 整行可点，选中的带 `data-selected`；`data-version-id`、`data-pulled`；地址里 `version` 指向的那一行带 `data-located`                                                                                                                                                                                                                                                                                                                                                                                             |
| `history-detail`                                                                                                | 右栏的版本详情                                                         | `data-version-id`；头上是 `history-origin`、`history-records`、`history-not-pulled`、`history-outside`、`history-copy-id` 与动作 `history-open-request`、`history-restore`、`my-changes-full-data`；下面左边是这个版本改动的记录（改动清单 `my-changes-list`），右边是选中记录的详情 `my-changes-record`                                                                                                                                                                                                         |
| `my-changes-record`、`my-changes-detail-head`、`my-changes-field`                                               | 一条记录的详情、它的头部与字段行（修改页签与历史页签共用）             | 头部是记录名、实体与操作徽标，最右边是工具（修改页签是 `my-changes-full-data` 与 `my-changes-hide-same`）；`data-operation`；字段行带 `data-field`、`data-changed`——改了的字段写改前（红）与改后（绿），历史页签里其余字段原样列出作上下文（`data-changed="false"`，淡色）；没有字段可列时写「没有字段差异」，新增后又删除写「推送后云端不留这条记录」                                                                                                                                                           |
| `my-changes-full-data`、`my-changes-full`                                                                       | 「查看这个版本的完整数据」开关与完整数据（只读）                       | 开关带 `aria-pressed`，按下时写「查看改动的记录」、代替记录的字段差异；历史页签是这个版本的全部记录；修改页签（2026-12-11 用户要求）是云端基线版本叠上未推送的修改，基线读到之前占位、离线且没读过时写明需要联网，选中另一条记录回到字段差异；推送弹窗里没有这个开关                                                                                                                                                                                                                                             |

### 概览与搜索页的标识（ADMIN-US-247）

概览 `/dashboard` 与搜索页 `/search` 是协作包的原生 DOM（`client/workbench-dashboard.ts`、`client/workbench-search.ts`），三端同一份：

- 概览 `dashboard-page`：统计卡区 `dashboard-metrics`，每张卡 `dashboard-metric-card`（`data-entity` 为 `<命名空间>/<实体名>`，读到计数后带 `data-count`），计数到齐后的记录总数 `dashboard-total` 与全为 0 时的空态 `dashboard-empty`；副本还没打开时 `dashboard-opening`（带搜索打开期间另有 `search-indexing`）；分支状态区 `dashboard-sync-status`，四项 `dashboard-sync-item`（`data-item` 取 `branch`、`pushable`、`pullable`、`pending-review`，有值时带 `data-value`；`pending-review` 点开 `/pulls?group=review`，变更请求页按地址的 `group` 停在「待我审核」分组），离线标记 `dashboard-offline`；连接状态 `dashboard-connection-status` 不渲染（2026-12-07 状态栏工作起：连接点移到底部状态栏的 `database-connection-status`，用例断言概览里不出现）。「记录数」标题与「当前分支」说明 `dashboard-metrics-scope` 按 2026-12-11 拍板不渲染；快捷操作 `dashboard-quick-actions` 按同日拍板删除不回。
- 搜索页 `search-page`：范围说明 `search-scope`、输入框 `search-input`、状态行 `search-state`、结果列表 `search-results`，每条 `search-result`（`data-entity`、`data-record-id`），下一页 `search-load-more`；副本还没打开 `search-opening`，建立索引期间 `search-indexing`，暂不可用 `search-unavailable`（带原因）与重试 `search-retry`。
- 浏览器用例的注入点 `search-install`（`src/client/test-points.ts`）：停住以观察建立索引，抛错以注入索引建立失败。

### 主动作、送审对话框与变更请求页的标识（ADMIN-US-262）

主动作的判定是 `src/submission.ts` 的纯函数 `mainActionOf()`（服务端的送审命令用同一张表裁决），内核快照的 `mainAction` 在它之上叠加停用原因表
（`src/client/sync-reasons.ts`）的原因；三端经同名绑定读 `useSyncWorkbench().mainAction`。主动作不进顶栏。

- `my-changes-main-action`（「我的修改」页页底推送按钮旁）与 `branch-main-action`（分支菜单末尾）：同一个判定与执行，带 `data-action`：`submit`、`push-and-submit`、`request-merge`、`push-and-request-merge`、`merge-to-main`（无需审核档、有合并权时的一键合并到主干，ADMIN-US-262 步骤四）、`view-change-request`；停用时保留、可聚焦，`aria-disabled` 并经 `aria-describedby`（分支菜单里是 `aria-description`）读出原因与下一步，原因码在 `data-disabled-reason`。没有主动作（在主干位置、不是我的分支、没有编辑权、分支已合并）时不渲染。
- 送审对话框 `submit-dialog`（`data-mode`：`submit`、`request-merge`、`merge-to-main`）：内含 `submit-dialog-title`（预填分支名；送审升级前未送审的那一条时预填它原来的标题）、`submit-dialog-description`、`submit-dialog-confirm`（标题为空时 `aria-disabled` 并读出原因）、`submit-dialog-cancel`，重读之后要求再确认时有 `submit-dialog-notice`；推送并送审时先列出将推送的记录（`push-confirm-row`），合并到主干时先列出将进入主干的记录（同一种 `push-confirm-row`），确认按钮是「合并到主干」。
- 变更请求页：`change-request-withdraw`（`data-role`：作者是 `withdraw`「撤回」，有合并权的其他成员是 `close`「关闭」，同一条 `pr_state` 改为已关闭）、`change-request-reopen`（已关闭、分支还没合并时「重新打开」，改回审核中并在同一事务里生成合并预览）、`change-request-submit`（升级前未送审的那一条给分支所有者的「送审」，无需审核时写作「请求合并」）。分三步时的单独创建、单独送审与「重开为未送审」三个入口已撤下。审核中再推送（AC#5）：分支所有者在本机打开着这条分支、本机 ↑N 大于 0 时，标题卡里写明本机还有 N 项未推送、审核的仍是已推送的版本（`pr-unpushed-note`，`role="status"`，N 与顶栏的 ↑N 相同）；分支有审核中的变更请求时推送确认条写明推送会更新它（`push-confirm-review`）。
- 预览待刷新与打开即重算（步骤三）：「预览待刷新」的口径是 `src/preview.ts` 的纯函数（服务端 `currentCandidate()` 与只持有审核权时的刷新限制用同一份），读取工作台时按标识补读审核中变更请求当前预览的五列摘要（`TeamPage.previews`）。列表项旁与变更请求页上的标记 `preview-stale`（带 `data-pr-id` 与 `data-place`：`list`、`page`，列表项的名称仍是「标题 · 状态」，经 `aria-describedby` 读出）；打开变更请求页时预览待刷新、调用者有权就自动发一次 `candidate`（同一组「修订号 + 主干头」只发一次，失败不重试，收到 stale 当作别人已经刷新、静默重读），之后给出「刷新合并预览」`preview-refresh`；写明下一步的 `preview-refresh-note`（`data-reason`：`refreshing`、`conflict`——只有审核权且本机预判有冲突，等待分支所有者处理、`waiting`——只读成员等有权的人打开）。批准与合并做不了时保留、可聚焦，`aria-disabled` 并经 `aria-describedby` 读出写在下方的原因 `pr-approve-reason`、`pr-merge-reason`（`data-code`：`preview-stale`、`conflicts`、`checks`，批准另有 `stage-waiting`（ADMIN-US-263：本人合格的阶段都在等前置阶段完成），合并另有 `blockers`、`threads`，步骤五再加 `branch-blockers`、`branch-threads`）。合并预览有冲突或检查不通过时审核区写明出路（`preview-outlet`，`data-issue`：`conflict`、`check`），「检查」页签逐项用记录显示名与字段标签写明在哪（`preview-issue`）。冲突选择表单的按钮写作「按所选重新生成合并预览」，没有冲突时没有手动生成的入口。
- 三类通知（步骤三）：有人请你审核（`review-requested`）、请你合并（`merge-requested`）与你审核过的变更请求有了新版本（`new-version`），通知行带 `data-notice-kind`；点开打开对应的变更请求。
- 退回修改与必须处理的讨论按分支延续（步骤五，契约 C12）：拦截项的判定是 `src/approval.ts` 的纯函数 `branchBlockers()`（每名审核者取在这条分支各条变更请求上的最近一次结论，必须处理的讨论按线程计，已合并的不参与），服务端 `merge` 与 `merge_branch` 用它裁决（`review`、`thread`，`details` 的 `reviews`、`threads` 逐项写明变更请求的标识与标题），变更请求详情的 `governance` 按它推导（`blockers`、`threads` 各项的 `prId` 是所在的变更请求，`requests` 是拦截项所在的其他几条）。变更请求页上拦截项在同一条分支另一条变更请求上时按那一条分组 `pr-blocking-request`（`data-pr-id`），写明标题、状态与有哪几项，打开它是 `pr-blocking-open`；合并停用的原因码另有 `branch-blockers`、`branch-threads`（在本条上的照旧是 `blockers`、`threads`）。分支还没合并的已关闭变更请求上，记在它上面的退回修改照样有 `pr-dismiss`，讨论照样有 `pr-resolve-thread`（没有回复）。一键合并被拦下时提示写明拦在哪一条的哪几项上，主动作不预先停用。另存为新分支沿来源链延续（AC#14）：判定改用 `lineageBlockers()`，新分支的拦截项是它自己与 `originTaskId` 来源链上各条未合并分支（`lineageOf()`）的拦截项的并集，各条分别判定、解除仍在原来那条变更请求上进行；`merge` 与 `merge_branch` 另读来源链上各条分支的变更请求、审核记录与必须处理的线程（只多读不多锁），`details` 与 `requests` 的各项另带 `taskId` 与 `branch`（分支名）。拦截项在另存前的原分支上时，`pr-blocking-request` 的标题连分支名写明，合并停用的原因码是 `origin-blockers`、`origin-threads`，一键合并被拒的提示同样连分支名写明。另存本身不拒绝（分叉之后经需要处理另存照常）。来源链深度上限 100 层（`src/approval.ts` 的 `lineageLimit`，RV-01a239c809df74599b501219fa5b274d）：`merge` 与 `merge_branch` 在取任何行锁之前经加载器的 `taskLineage()` 一次读出来源链（PostgreSQL 上一条递归查询，最多 100 条来源分支），锁内按标识一起读这些分支名下的变更请求、审核记录与必须处理的线程，往返次数与深度无关；超过上限时以 `limit` 拒绝（「来源链过长（超过 100 层），无法合并」，`details.limit`）。变更请求详情读到第 100 层就停，`governance.lineageTooLong` 为 true，合并停用的原因码是 `lineage-limit`。

### 变更请求页的审批阶段与排除名单（ADMIN-US-263）

批准由服务端归入阶段（`src/approval.ts` 的 `stageAssignment()`，服务端的合并校验与变更请求页用同一份），审核者不选阶段，变更请求页没有阶段下拉；
排除名单是同一文件的 `reviewExclusion()`（第一类作者、第四类在当前合并预览上手动填写过取值的人）。

- `pr-stage`：审核区里每个审批阶段一行，带 `data-stage-id` 与 `data-complete`（`true`、`false`）；文字为「{阶段}：已满足（已有 n 人）」或「{阶段}：已有 n 人，还差 m 人」，有人计入时另起一行「计入此阶段：…」。
- `approval-retention-note` 显示批准前的规则。阶段有沿用批准时 `pr-stage` 带 `data-carried="true"`。`approval-carried` 带 `data-approval-preview`，记录原先批准的预览（ADMIN-US-264）。
- `pr-stage-hint`：阶段行上的说明，`data-kind` 取 `full`（此阶段已满，批准已接受、暂不计入）、`waiting`（批准已接受，等前置阶段完成后计入此阶段）、`counted-elsewhere`（名单指定的人的批准已计入别的阶段；按 `approval.ts` 的 `reassignment()` 三选一：再批准一次即改计入这一阶段、那个阶段另有一名合格成员批准之后再批准一次即改计入、只写已计入哪个阶段）。还没有合并预览时没有说明。
- 批准停用的原因码 `stage-waiting`（见上节 `pr-approve-reason`）写明在等哪几个阶段完成。
- `pr-review-ineligible`（有审核权但不合格时的说明，`role="note"`）带 `data-reason`：`author`、`not-assigned`，以及 `manual-value`（在当前合并预览上手动填写过取值：没有批准，退回修改照常）。
- `pr-dismiss` 不对排除名单上的人渲染（只按这一条变更请求判定）；服务端 `dismiss` 按整条分支上未合并的变更请求判定，在任一条的名单上都以 `forbidden` 拒绝。
- 「后续阶段可以审核了」的通知行带 `data-notice-kind="stage-ready"`。

### 变更请求页一屏：合并条件清单、改动、讨论与版本（ADMIN-US-263 步骤三）

变更请求页是一屏，没有页签（原来的「改动」「检查」「讨论」「版本」页签与它们的 `role="tab"` 都已去掉）。清单按 `src/merge-conditions.ts` 的
`detailConditions()` 现算（顺序同服务端合并校验的 `mergeConditions()`，第一项未满足之后的各项为等待中），结论动作的停用原因取 `firstUnmet()`。

- 布局：`pr-detail`（尺寸容器）、`pr-header`（标题卡）、`pr-changes`（改动）、`pr-discussions`（讨论）、`pr-history`（「版本与历史合并预览」，`<details>`，默认收起；从「我的修改」页历史页签的版本详情打开时展开一次）。
- 清单：`merge-checklist`，每一项 `merge-condition`（`id="merge-condition-<key>"`，带 `data-condition` 与 `data-state`：`met`、`unmet`、`waiting`），合并预览摘要 `pr-preview-summary`；已合并的变更请求只显示一行 `merge-checklist-merged`，没有逐项与结论动作。
- 审批阶段的出路：`stage-approvers`（还能批准的人）、`stage-no-approver`（当前没有可以批准的成员）、`stage-outlet-invite`（「邀请审核者」，打开邀请页并把焦点放在角色下拉上）、`stage-outlet-protection`（「修改主干保护」）、`stage-admins`（可以联系的管理员）。
- 离线：`pr-offline`（`role="status"`，`data-code="offline"`）；停用的结论与评论入口带 `data-disabled-reason="offline"`，以 `aria-describedby` 指向它，点击时焦点移到它上面。
- 评论：改动里的 `change-comment`（带 `data-record-id`、`data-field`）与其下的 `change-composer`，提及成员的 `pr-mention`（fieldset，内含 `input[data-member-id]`），评论整条变更请求的 `pr-comment-form`，评论的保存与删除 `pr-comment-save`、`pr-comment-delete`。
- 讨论：`thread-anchor`（讨论落在哪条记录、哪个字段）、`thread-locate`（「定位到改动」），讨论本身 `id="thread-<id>"`（`tabIndex = -1`，清单的「查看讨论」与通知打开时焦点移到它上面）。
- 改动：检查未通过的标记 `diff-check-issue`（落在对应字段行上，不在改动字段里的落在记录行上），锚点 `id="diff:<key>:<record>[:<field>]"`。
- 通知：被提及（`mentioned`，打开时定位到那条讨论）、被退回修改（`returned`）与已合并（`merged`）的通知行带对应的 `data-notice-kind`。

### 批准并合并与通过后自动合并（ADMIN-US-263 步骤三）

两条命令：`approve_merge`（批准与合并的并集：`prId`、`candidateId`、`expectedSource`、`expectedTarget`、`reason`、`expectedRevision`，服务端在同一
事务里先批准再合并，审计写 `review` 与 `merge` 两条、带同一个操作标识，合并的结果带 `trigger: 'approve_merge'`）与 `auto_merge`（`prId`、
`enabled`、`expectedRevision`，开启要合并权、变更请求在审核中、主干保护至少有一个审批阶段）。自动合并记在变更请求行的 `auto_merge_by`、
`auto_merge_generation`、`auto_merge_source` 三列（迁移 `202612060263_auto_merge.sql`，投影 `admin_prs` 带出），批准到位时复核开启者与来源头后以开启者
的身份合并（合并审计 `trigger: 'auto_merge'`、`mergedBy` 是开启者）；复核不过、来源有新版本、撤回或关闭时清掉，结果带 `autoMergeLapsed` 或
`autoMergeCleared`，开启者（批准时复核不过另有作者）收到 `auto-merge-lapsed` 通知。

- `pr-approve-merge`：「批准并合并」，只在同时持有审核与合并权、可以批准、且只差自己这一个批准（`merge-conditions.ts` 的 `onlyMyApproval()`）时出现；离线时保留停用。
- `auto-merge`：变更请求在审核中、主干保护有审批阶段时的一块；`auto-merge-status`（带 `data-enabled`，写明开启者）、`auto-merge-toggle`（只对持有合并权的成员，带 `data-enabled`）、`auto-merge-lapsed`（开启者已失去合并权或来源已变，提前写明已失效）、`auto-merge-manual`（已开启且条件全部满足：只在批准时触发，需手动合并）。
- 通知行 `data-notice-kind="auto-merge-lapsed"`，按原因（`permission`、`source-updated`、`withdrawn`、`closed`、`disabled`）各有一句。

### 邀请落地卡片与邀请页的标识（ADMIN-US-245）

落地卡片（`src/client/invitation-card.ts`，三端同一份原生 DOM）出现在「还不是成员」页与无权访问页（曾是成员、此设备留有锁定副本）的说明上方，已是成员时出现在落地页面的内容区上方；
它的状态只信预览函数 `admin_invitation_preview()` 的返回，裁决只信命令。

- `invite-card`：卡片，`data-state` 取 `loading`、`joinable`、`member`、`expired`、`declined`、`voided`、`invalid`、`offline`、`uncertain` 之一。只有 `joinable` 与 `member` 显示工作台名；`voided` 是已撤销、邀请人已失权、已被使用三种原因的同一种呈现；`invalid` 是身份不符（邮箱不匹配、未验证）或链接被改动，不显示工作台名、邀请人、角色与受邀邮箱。
- 卡片内：`invite-join`（加入）、`invite-decline` 与 `invite-decline-confirm`（拒绝与二次确认）、`invite-enter-workbench`（已是成员时只导航，不发加入命令）、`invite-switch-account`（换用其他账号，回到带着邀请片段的登录页）、`invite-retry`（结果未确认时重试，沿用原幂等键与令牌）、`invite-close`、`invite-role-name`（角色名）。
- 两页上的粘贴框：`invite-paste`（输入）与 `invite-paste-open`（打开）；粘贴有效的邀请链接会打开同一张卡片，并把邀请片段写到地址上。
- 邀请成员页：`invite-page`、`invite-email`、`invite-role`（角色下拉；超出自己权限的角色选项 `disabled`，原因写在选项说明里）、`invite-role-list`（五个角色各一句说明）、`invite-role-default`（带 `data-default-role` 与 `data-preselected`）、`invite-create`（离线时 `aria-disabled`，经 `aria-describedby` 指向 `invite-offline-note`）、`invite-exists` 与 `invite-goto-member`（给现有成员发邀请在表单内被拦下）。
- 创建结果框 `invite-result`（`data-state` 取 `created`、`applied`、`uncertain`）：只读的 `invite-link`、`invite-copy-link`、`invite-copy-text`、`invite-text` 与 `invite-retry`。
- 邀请记录页：`invitations-page`、`invitation-resend`、`invitation-revoke`、`invitation-member-note`（对方已是成员的标注）、`invitations-offline-note`；重发升级前发出的自定义权限邀请时的角色对话框 `invitation-role-dialog`、`invitation-role-select`、`invitation-role-confirm`。

邀请令牌的去向：明文令牌只在邀请链接的片段、页面内存与创建、加入、拒绝命令的请求体里；服务端只保存 SHA-256 摘要，预览函数只收摘要。
令牌不进请求地址、本机存储（含登录回跳地址的查询参数与外壳页签栏存的地址）、日志与审计详情。

### 本机副本修复的标识（ADMIN-US-236）

- 需要处理条目：`attention-item` 的 `data-kind` 取 `local-copy`，另带 `data-subkind`（`mirror` 主干镜像上有误写、`reload` 需要重新载入本机副本）；`attention-action` 的 `data-action` 取 `move-mirror`（误写条目）与 `reload`（重新载入条目）。做不了时保留、可聚焦，`aria-disabled` 并经 `attention-action-reason` 读出原因，内核给的原因（尚未提供、此浏览器不能保存修复进度、没有编辑权）先于离线原因；重新载入交付之前 `reload` 一直停用并写明尚未提供。
- `mirror-dirty` 遮罩（`space-gate`，`data-reason="mirror-dirty"`）：列出的记录 `mirror-gate-record`（记录显示名，不带错误码）、「搬到新分支」`mirror-gate-move`（`data-action="move-mirror"`；修复停用时 `aria-disabled` 并经 `aria-describedby` 读出原因，点了不进确认）；唯一的出路是「搬到新分支」（本机工作台库下线之后没有本机数据那条出路，ADMIN-US-267）。
- 「搬到新分支」的确认（遮罩上的第二步，与「我的修改」页条目上的确认框 `attention-move-mirror-dialog`）：`mirror-move-confirm`（写明搬几条、新分支的名称）、本页有未保存的输入时的 `mirror-move-unsaved`、`mirror-move-cancel`、`mirror-move-accept`。
- 「重新载入本机副本」（故事的步骤三至五）的对话框、步骤、核对清单与 `repairing` 遮罩还没有交付，标识登记在 ADMIN-US-227 的表里，交付时补进这一节。

### 更新分支的标识（ADMIN-US-256）

- 分支菜单里的「更新分支」`branch-update`（`role="menuitem"`，`data-position="branch"`）：当前位置是仅在此设备、已推送或审核中的我的分支并且落后主干、功能权限表判为可用（没有编辑权时不出现）时才有；做不了时保留、可聚焦，`aria-disabled` 并经 `aria-description` 读出原因，原因码在 `data-disabled-reason`（停用原因表，例如 `offline`；ADMIN-US-257 起审核中的分支照常可用，不再有 `change-request-open`）。
- 有冲突时先打开冲突处理对话框 `conflict-dialog`，带 `data-scene="update"`（变更请求里是 `change-request`），里面的标识同 ADMIN-US-255 的冲突面板（`conflict-item`、`conflict-use-source`、`conflict-use-target`、`conflict-confirm`、`conflict-cancel` 等），确认按钮写作「按所选更新分支」；取消与 Esc 零变化。
- 确认框 `branch-update-confirm`（`data-kind`：`local` 仅在此设备、`pushed` 已推送）：`branch-update-lines` 里每行一个 `li`，逐行写明会发生什么；`branch-update-cancel` 与 `branch-update-accept`（已推送时写作「更新并推送」）。
- 结果提示 `branch-update-result`（不是一轮、不带轮次，下一轮开始时清除）：`data-outcome` 取 `done`、`refused`，`data-kind` 同上；被定向检查拦下时每一项是 `branch-update-problem`（`data-record-id`）。接替状态与「更新前的历史」等其余标识随故事的后续步骤交付，登记见 ADMIN-US-227 的表。

### 成员与权限页与账号菜单的标识（ADMIN-US-241）

| 标识                                 | 元素                                                 | 说明                                                                                                                                                                                                                           |
| ------------------------------------ | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `member-row`                         | 成员表的一行                                         | 带 `data-member-id` 与 `data-role`（服务端记着的角色键：`admin`、`merger`、`editor`、`reviewer`、`viewer`，权限组合不等于任何预设时是 `custom`）                                                                               |
| `member-role`                        | 行内的角色下拉                                       | 取值是角色键或 `custom`；停用时 `aria-disabled="true"` 并经 `aria-describedby` 指向原因，不可选的角色选项 `disabled` 且选项文字里带原因                                                                                        |
| `member-custom`、`member-permission` | 「自定义…」折叠区（`details`）与里面的六个权限勾选框 | 折叠区只在显示为自定义的行里；勾选框带 `data-permission`，查看恒为勾选且不能取消                                                                                                                                               |
| `member-reason`                      | 停用原因的文字                                       | 一行可有几条，被停用的控件经 `aria-describedby` 指向各自的那条                                                                                                                                                                 |
| `member-stale`                       | 并发提示                                             | 另一名管理员先改了这名成员之后出现，写明这一行显示的是最新角色                                                                                                                                                                 |
| `member-save`、`member-remove`       | 保存与移除成员按钮                                   | 没有改动时保存是原生停用；其余停用用 `aria-disabled`；自己那一行没有移除                                                                                                                                                       |
| `member-confirm`                     | 改角色与移除的确认框（`dialog`）                     | 内含 `member-confirm-effect`（每条后果一行，带 `data-effect`：`no-edit`、`approvals`、`stage`、`self-manage`、`owned`）、`member-confirm-protection`（调整审批阶段的入口）、`member-confirm-submit` 与 `member-confirm-cancel` |
| `members-offline`                    | 离线冷启动时的说明                                   | 页面没有成员名单，只写明成员与权限需要联网                                                                                                                                                                                     |
| `account-role`                       | 账号菜单里的「我的角色」行                           | 带 `data-role`（角色键，授权未知时是 `unknown`），读位置信号里工作台的角色                                                                                                                                                     |
| `account-link`                       | 账号菜单里使用方自己的链接                           | 只有使用方给了 `links` 才有（ADMIN-US-291）                                                                                                                                                                                    |

### 主干保护页的标识（ADMIN-US-243）

| 标识                                                                  | 元素                                                                     | 说明                                                                                                                                                                                                                         |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `protection-page`                                                     | 「主干保护」页（`/protection`）                                          | 页面按分区登记表组织，没有登记的分区不渲染                                                                                                                                                                                   |
| `settings-section`                                                    | 一个分区                                                                 | 带 `data-section`（本故事是 `protection`）                                                                                                                                                                                   |
| `protection-level`、`protection-level-option`                         | 三档单选组与其中一档                                                     | 一档带 `data-level`：`none`（无需审核）、`review`（需要审核）、`staged`（多级审批）；单选的说明经 `aria-describedby` 读出                                                                                                    |
| `protection-revision`                                                 | 主干保护的修订号                                                         | 文字为「修订 N」                                                                                                                                                                                                             |
| `keep-approvals-toggle`                                               | 保留批准开关（ADMIN-US-264）                                             | 随审批阶段一并保存。无需审核时停用，原因经 `aria-describedby` 读出。                                                                                                                                                         |
| `stage-card`、`stage-add`、`stage-remove`                             | 阶段卡片、添加与删除阶段                                                 | 卡片带 `data-stage-id`；离线只读时阶段清单的每一项也是 `stage-card`；最后一个阶段的删除用 `aria-disabled` 保留焦点                                                                                                           |
| `stage-reviewer`                                                      | 指定审核人的勾选框                                                       | 带 `data-member-id`；不合格时带 `data-ineligible`：`no-review`（没有审核权）、`left`（已离开的成员）                                                                                                                         |
| `stage-field-error`                                                   | 阶段名与所需人数的行内错误                                               | 人数须为 1～100 的整数、阶段名不能为空                                                                                                                                                                                       |
| `stage-shortfall`、`protection-reviewer-hint`                         | 合格审核者不足的警告（阶段卡片上、「需要审核」一档下方）                 | 带 `data-severity`：`shortfall`（少于所需人数）、`self-review`（恰好等于）；出路是 `protection-outlet`（带 `data-outlet`：`invite`、`members`、`none`），不拦保存                                                            |
| `protection-coverage`                                                 | 多级审批的阶段列表下方，全部阶段放在一起的合格审核者警告（ADMIN-US-263） | 按一人只计一个阶段算，带 `data-severity`：`shortfall`（凑不齐全部阶段，写明共需与至多凑得出的人次）、`self-review`（刚好够，写明还没有阶段卡片写到的关键成员）；出路同上，不拦保存；有阶段单看就不够或所需人数不合规时不出现 |
| `settings-save`、`protection-reason`                                  | 保存按钮与它停用的原因                                                   | 停用用 `aria-disabled` 保留焦点，`aria-describedby` 指向原因（没有改动、配置问题、离线）                                                                                                                                     |
| `settings-confirm`                                                    | 保存前的确认框（`dialog`）                                               | 内含 `settings-confirm-effect`（带 `data-effect`：`level`、`shown-as`、`replaced`、`requests`（带 `data-count`）、`notify`）、`settings-confirm-submit` 与 `settings-confirm-cancel`                                         |
| `settings-stale`、`settings-reload`                                   | 配置已在别处被修改的提示条与「载入最新」                                 | 没保存的输入仍在；按旧修订号保存被拒之后提示条写明保存被拒                                                                                                                                                                   |
| `settings-read-at`、`protection-offline-reason`、`protection-offline` | 离线只读时的读取时间与原因；从未在线读到过时的说明                       | 读取时间带 `data-read-at`（ISO 时间）；三档与保存经 `aria-describedby` 读出离线原因                                                                                                                                          |

主干保护变更的通知行带 `data-notice-kind="protection"`，写明调整人、原档与新档（含新修订号）和新档的说明。

### 退出工作台与接任的标识（ADMIN-US-272）

| 标识                                 | 元素                                   | 说明                                                                                                                                                                                                                                                                                                                                                               |
| ------------------------------------ | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `workbench-leave`                    | 账号菜单里的「退出工作台」             | 在工作台里、内核登记了退出流程时出现（`leave-workbench-entry.ts`），排在 `account-role` 之下、「退出账号」之上；离线时保留、可聚焦但 `aria-disabled`，带 `data-disabled-reason="offline"` 并经 `aria-describedby` 读出需要联网；被拦下（未保存的输入、其他标签页的未保存输入、等待确认结果的请求核对不出结果）时原因显示在菜单里                                   |
| `leave-confirm`                      | 退出确认框（`dialog`）                 | 内含 `leave-confirm-effect`（每条后果一行，带 `data-effect`：`unpushed`（带 `data-count`，有未推送修改时行内有 `unpushed-export`）、`owned`（带 `data-branches`、`data-requests`）、`unsent`（每条没送达、退出后不会再发出的请求一行）、`tabs`（带 `data-count`））、`leave-confirm-submit`（结果未确认时文字改为「重试」，沿用原幂等键）与 `leave-confirm-cancel` |
| `leave-successor`                    | 接任者选择（`select`）                 | 退出之后不再有六项俱全的有效成员时出现，可选的是除本人之外的全部有效成员（选项值是成员标识），没有预选；没选时 `leave-confirm-submit` 带 `aria-disabled` 并经 `aria-describedby` 读出原因                                                                                                                                                                          |
| `leave-no-successor`、`leave-invite` | 只剩本人一名成员时的说明与「邀请成员」 | 同一个 `leave-confirm` 里，没有 `leave-confirm-submit`；`leave-invite` 前往 `/invite`，`leave-confirm-cancel` 关闭                                                                                                                                                                                                                                                 |

退出之后的无权访问页沿用 ADMIN-US-233 的 `space-left-notice`，`data-reason` 取 `left`（被移出时是 `removed`），带 `data-unpushed`；给管理员的「成员离开后的遗留」通知行带 `data-notice-kind="member-left"`、`data-branches` 与 `data-requests`，名下没有进行中的分支与变更请求时不发。

## 应用自己的页面与本机数据

协作包不认识任何业务（模板的商城在模板里，见开头）。应用要在工作台里放自己的页面、另开自己的本机库，用下面几个公开入口接进来，不改协作包的源码。例子是模板的订单包 [`rx-admin-template/packages/orders/`](https://github.com/aiao-io/aiao/tree/1196d0fb/rx-admin-template/packages/orders/)。不带框架怎样挂工作台本身，见 [`apps/rx-collaboration-e2e/page/`](../../apps/rx-collaboration-e2e/page/)；那一页没有登记自己的页面与数据。

| 要做的事               | 入口                                                                                                                                                                                          |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 登记页面               | 一份 `WorkbenchPageEntry[]`，交给 `SpaceRouteBridge`、`spaceRouteOf()` 与菜单；`offlineShell: offlineShellFor(pages)` 让这些页面离线也打得开（页面的段写在离线外壳脚本地址的 `pages` 参数里） |
| 登记另开的本机库       | `/auth` 的 `registerAppLocalData()`，在挂载账号菜单之前调用：它列进「此设备上的数据」，随工作台副本一起移除（必须给出库工厂 `database`），未推送的条数写进退出账号与退出工作台的确认框        |
| 补词条                 | `/auth` 的 `registerMessages()`：登记之后 `tx()` 才把这些中文原文交给应用翻译；中英文两份都由应用放进自己的翻译运行时，键是 `collaboration.<中文原文>`，缺了就显示这个键                      |
| 判定自己的功能可不可用 | `/page` 的 `appFeatureState(feature, snapshotGrants(…))`：与内置功能同一套规则。界面不是安全边界，应用的服务端入口要自己判权限                                                                |
| 用同一套控件画页面     | `/page`：对话框、按钮、表单控件、日期、图标、状态栏右侧的页面信息、未保存输入的登记、每个工作台的锁名与库名                                                                                   |

## 测试支持

五个入口、一份用例清单与一个起停一次性栈的命令随包交付，只给应用的测试与核对脚本用：

| 入口                   | 内容                                                                                                                                                                             | 在哪里用                                               | 另外要装的                                       |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ | ------------------------------------------------ |
| `./testing`            | 本机库的 PGlite 夹具、三端契约断言、给控件用的 happy-dom 窗口                                                                                                                    | vitest                                                 | `@aiao/rx-adapter-pglite`、`vitest`、`happy-dom` |
| `./testing/source`     | 核对源码与文档：功能入口、权限组合、停用说法、安装入口、启用的主题，页面的词条、文字对比度、站内链接与命令去向，以及一份用例源码里声明了哪些用例                                 | Node 里的单测                                          | `typescript` 5 或 6                              |
| `./testing/server`     | 一次性 PostgreSQL 的集成用例夹具：起库、账号与成员、在本进程里执行协作命令、安装与升级前后怎么比，以及让两条命令在事务中途撞上。带自己迁移的应用用它核对自己的安装基线与旧库升级 | Node 里的集成用例，要 Docker                           | —                                                |
| `./testing/fixtures`   | 起停一次性栈的命令用的夹具服务 `fixtureService()`，应用的夹具扩展（`FixtureExtension`）在集成用例里经它核对；没有类型声明，类型写在脚本的 JSDoc 里                               | Node 里的集成用例                                      | —                                                |
| `./testing/e2e`        | 命令驱动与夹具服务的客户端                                                                                                                                                       | Playwright，先设好 `ADMIN_E2E_FIXTURES`                | `@playwright/test`                               |
| `./testing/cases.json` | 协作包与 `@aiao/error-reporting` 的用例标题与 Nx 目标                                                                                                                            | 应用自己的核对脚本，按 JSON 读                         | —                                                |
| `./testing/stack`      | 命令 `rx-admin-collaboration-e2e` 的脚本，见[在一次性栈上跑全栈用例](#在一次性栈上跑全栈用例)                                                                                    | `playwright.config.ts` 里取它的路径，不载入；要 Docker | `@playwright/test`                               |

- **不是稳定接口。** 换一个包就可能不兼容；不兼容的改动写进「装进别的仓库」里的升级表。
- **不会进应用。** `dist/` 里的 `*.testing.js`、`*-fixture.js` 与 `testing.js` 是测试支持文件，不是运行代码：只有上面这几个入口与命令载入它们，命令服务、安装命令和界面的入口都不载入。查包的内容时按这个认，也不要按路径直接引用。正式入口或命令引用到测试助手、夹具，打包就停下，并写明是哪个入口、经过哪些文件。应用的 Tailwind 也不扫描它们（`@source not`，要 Tailwind 4.1 以上）。
- **可选 peer 不限版本。** npm 与严格核对的 pnpm 拿可选 peer 的范围去比应用装着的那一份，不管它用不用测试入口，所以协作包不写范围，版本不合时安装不会提醒。`./testing/source` 要 TypeScript 5 或 6：7 的包根不再带编译器接口，载入不报错，调用才失败。`vitest` 另有限制：平台包（如 `@aiao/rx`）把自己的可选 peer `vitest` 钉在一个版本上，应用装着别的版本时仍会报冲突，那是和平台包的。
- **用例清单。** 包里没有用例。应用的文档拿这两个包的用例作证据时，用这份清单核对它们还在不在：按包名列着 Nx 项目与 `project.json` 里写明的目标，每份用例文件分会运行的（`cases`）与静态就能判定不会运行的（`excluded`）。打包时从源码生成（`scripts/case-list.mjs`），所以只改用例标题也会得到新的包版本；用例改名、删掉或停用之后，引用它的应用在换包时查得出来。
- **与应用用同一份模块。** `installSyncWorkbench()` 这类助手改的是应用正在读的状态，所以放在同一个包里，不另外打一个。

在别的仓库里用 `./testing`，要让 vitest 转换这几个包，不然它们由 Node 直接加载，而表格库的产物 Node 加载不了。`@ui-sdk/*` 也要：控件只在模块第一次载入时登记，转换之后 `installUiSdkDom()` 才能给每个新窗口再登记一次。

```ts
// vitest.config.ts
export default defineConfig({
  test: { server: { deps: { inline: ['@aiao/rx-collaboration', '@aiao/rx-model', /@ui-sdk/] } } }
});
```

### 在一次性栈上跑全栈用例

命令 `rx-admin-collaboration-e2e` 起一个只给这一轮用的 Supabase 栈，装好库，托管应用的产物，跑应用的 Playwright 用例，最后删掉栈。要 Docker、`bash`、`pnpm` 与 `@playwright/test`；栈的 compose 文件与脚本随包带着。

| 子命令                    | 做什么                                                                                                 |
| ------------------------- | ------------------------------------------------------------------------------------------------------ |
| `run [<playwright 参数>]` | 起栈，在应用的目录里跑 `playwright test`，核对报告与安装集，删栈。成功、失败与中断都只删自己起的那一个 |
| `serve`                   | 在已经起好的栈上装库，起命令入口、应用的页面与夹具服务。由 `playwright.config.ts` 当作 `webServer` 起  |
| `fixtures`                | 只起夹具服务，给已经部署好的环境用（`ADMIN_E2E_SUPABASE_URL` 等写明连哪里），同样由 `webServer` 起     |
| `verify-install`          | 核对栈里装出来的对象与登记的基线一致；`run` 最后会自己跑一次                                           |

被测的应用由环境变量 `ADMIN_E2E_APP` 指向的配置模块说明：

```js
// e2e-app.mjs
import path from 'node:path';
const directory = import.meta.dirname;
export default {
  directory, // playwright.config.ts 所在的目录
  schema: path.join(directory, 'collaboration-schema.json'), // 应用的数据模式清单
  sites: [{ port: 0, directory: path.join(directory, 'dist') }] // 要托管的产物；端口是相对起始端口的偏移，3 与 4 留给夹具和命令入口
};
```

应用有自己的迁移与夹具时，另给应用目录 `application` 与夹具模块 `fixtures`；完整的形状见包里 `scripts/e2e-app.mjs` 与 `scripts/e2e-fixtures.mjs` 的 `FixtureExtension`。

应用有自己的服务时登记在 `services`，它和协作服务一起起，运行模式也跟着 `ADMIN_E2E_COMMANDS`：

```js
services: [
  {
    name: 'my-service', // Edge Function 的函数名
    prefix: '/my-api', // 每个产物所在的源上的地址前缀，转发时去掉
    server: env => createMyServer(env), // Node 模式：交回还没有监听的 http.Server
    functions: path.join(directory, 'supabase/functions') // Edge 模式：函数目录，构建好之后再起
  }
];
```

服务只拿到 `SUPABASE_URL`、`SUPABASE_ANON_KEY` 与 `ADMIN_ALLOWED_ORIGINS`，拿不到数据库口令与签名密钥；Edge 模式下每个服务单独一个容器。

Playwright 的配置用到 `import.meta`，项目的 `package.json` 要写 `"type": "module"`：

```ts
// playwright.config.ts
import { defineConfig } from '@playwright/test';
import { fileURLToPath } from 'node:url';

process.env['ADMIN_E2E_APP'] = fileURLToPath(new URL('./e2e-app.mjs', import.meta.url));
process.env['ADMIN_E2E_PORT_BASE'] ??= '8330';
const port = Number(process.env['ADMIN_E2E_PORT_BASE']);
process.env['ADMIN_E2E_FIXTURES'] = `http://127.0.0.1:${port + 3}`;
const stackCommand = fileURLToPath(import.meta.resolve('@aiao/rx-collaboration/testing/stack'));

export default defineConfig({
  use: { baseURL: `http://127.0.0.1:${port}` },
  webServer: {
    command: `node "${stackCommand}" serve`, // 不经 pnpm exec：停服务的信号要直接送到它，它才来得及清理
    url: `http://127.0.0.1:${port}`,
    gracefulShutdown: { signal: 'SIGTERM', timeout: 15000 },
    timeout: 90000 // 装库与起命令入口的时间；Edge 模式第一次还要拉 supabase/edge-runtime 镜像，网慢时先 docker pull
  }
});
```

```bash
ADMIN_E2E_APP=e2e-app.mjs pnpm exec rx-admin-collaboration-e2e run
ADMIN_E2E_APP=e2e-app.mjs ADMIN_E2E_COMMANDS=edge pnpm exec rx-admin-collaboration-e2e run   # 命令改由 Edge Function 处理
```

`run` 把栈的状态文件写进系统的临时目录，跑完删掉，不写进 `node_modules`。

也可以直接用包里 `docker/` 下的 `supabase-ci-up.sh` 与 `supabase-ci-down.sh` 起停栈，两个脚本要用同样的环境变量：`SUPABASE_CI_STATE_DIR` 指定状态文件放在哪里（一个已有目录的绝对路径，不指定时写在脚本旁边），`SUPABASE_CI_INIT=none` 必须写上——平台自己的初始化不随包，不写就在起了容器之后报错。

## 验证

```bash
NX_NO_CLOUD=true pnpm nx run rx-collaboration:test
NX_NO_CLOUD=true pnpm nx run rx-collaboration:test-integration
NX_NO_CLOUD=true pnpm nx run rx-collaboration-e2e:e2e
NX_NO_CLOUD=true pnpm nx run rx-collaboration-e2e:e2e-packed
NX_NO_CLOUD=true pnpm nx run rx-admin-template-fullstack-e2e:e2e
NX_NO_CLOUD=true pnpm nx run rx-admin-template-fullstack-e2e:e2e -c edge
NX_NO_CLOUD=true pnpm nx run rx-admin-template-fullstack-e2e:e2e-edge
NX_NO_CLOUD=true pnpm nx run rx-admin-template-fullstack-e2e:e2e -- --grep ADMIN-US-224 --project=react
NX_NO_CLOUD=true DENO_BIN=~/.deno/bin/deno pnpm nx run rx-collaboration:test-deno
NX_NO_CLOUD=true pnpm nx run rx-collaboration:sql-templates-parity -- --base v0.0.30
NX_NO_CLOUD=true pnpm nx run-many -t typecheck,lint -p rx-collaboration
```

`test` 先扫一遍密钥（`rx-collaboration:secrets-check`）：本包与 `apps/rx-collaboration-e2e` 里被 git 跟踪的文件，只要有服务端角色的 JWT、`sb_secret_` 密钥、带口令的数据库连接串或私钥，就失败并写明文件与行号。用例要用假密钥时在运行时拼出来，不写成整段字面量。

`sql-templates-parity` 核对生成的迁移与原来手写的装出来是不是同一个库，起两个临时容器。手写的原文只在标签 `v0.0.30` 里，所以要带 `--base v0.0.30`，本地没有这个标签时先 `git fetch --tags`；不带会找不到文件。

`test-integration` 里旧版装的库怎么升级分两份。不带商城的（`released-upgrade`）从发布标签 `v0.0.31`、`v0.0.33` 取旧版的安装文件，本地没有标签时跳过并写明原因，CI 上没有就失败。带商城的在管理台模板的 `packages/shop-server`，用那里存下来的旧版文件，不要标签。

`e2e-packed` 把协作包打成 tgz、装进仓库外的项目，再用包里的命令跑同一组全栈用例，Node 与 Edge 两种命令入口各一遍（US-345 AC#5）。CI 不跑它，改了随包的栈脚本时手动跑一次。CI 上在仓库外起栈的是管理台模板的独立安装检查（`rx-admin-template:standalone-check`），它带着应用自己的夹具与商城服务，跑的是模板的用例。

**已部署目标**（ADMIN-US-217 AC#5）：`ADMIN_E2E_TARGET=deployed` 时（Nx 目标 `rx-admin-template-fullstack-e2e:e2e-deployed`），三端都打部署出的前端地址（`ADMIN_E2E_WEB_URLS`），不起测试服务，只起夹具服务（`rx-admin-collaboration-e2e fixtures`）：账号与验证码经部署栈的 Auth 管理接口（service key），工作台经初始化步骤（迁移所有者连接），邀请与接受经部署栈的 PostgREST 调平台的 RPC，令牌来自真实的验证码登录；两种目标的夹具是同一份实现（`scripts/e2e-fixtures.mjs`）。这个目标下另有 `rls`（PostgREST 与 Realtime 层的 RLS 矩阵，全栈用例 `e2e/deployed-rls.spec.ts`）、`otp-<端>`（真实发信的验证码登录与过期）与 `smoke-<端>`（回滚后的冒烟）几个项目。对本地预演栈跑用 `pnpm nx run rx-admin-template:e2e-local`（见 [部署与运维手册](https://github.com/aiao-io/aiao/blob/1196d0fb/rx-admin-template/deploy/README.md)）。

**三端浏览器测试跑在一次性 Supabase 栈上**（2026-11-29 owner 定）：`e2e` 经 `rx-admin-collaboration-e2e run`（`scripts/e2e-own-stack.mjs`，编排用 `@aiao/supabase-dev` 的 `runIsolatedStack`：成功、失败与中断都只删一次自己起的栈）每次起一个新的隔离栈（另一个 `SUPABASE_CI_ID`，不装平台的参考 SQL 与测试夹具，只补这套 compose 自己的 `shop` / `p2p` 空 schema 并等 Realtime 建好 `realtime.messages`），`browser-server.mjs` 在它上面按安装清单安装（平台的日志 SQL 在前、`rx_team` SQL 居中、协作包的迁移与应用自己的迁移在后，装完做安装集核对，ADMIN-US-281、ADMIN-US-290），跑完由 `scripts/verify-install-stack.mjs` 再做一次安装集核对，最后整栈 `down -v`。协作包的集成用例同样经安装清单在临时库上安装（`src/server/test-database.testing.ts`）。不在本 checkout 的共享测试栈上跑：那里的平台演示覆盖着同一个 `rx_caller_grants()`，平台的租户用例依赖它。参数原样交给 Playwright。

`test-integration` 里的命令契约测试（`contract.integration.spec.ts`）对 Node 入口与 Edge Function 入口各跑一遍同一套用例并要求结果逐项一致：两个入口都以专用角色经 transaction 模式的 PgBouncer 连一个干净的临时库，Edge Function 跑在按线上限额起的 `supabase/edge-runtime` 容器里。`e2e -c edge`（即 `ADMIN_E2E_COMMANDS=edge`）让三端的命令改打本机 Edge Function，不起任何 Node 协作服务。`e2e-edge` 是其中 React 一端、覆盖命令主路径的五条，仓库的 CI 在合并之前跑的就是它；整套 `-c edge` 只在本机跑。Edge 模式下测试服务停下时把函数容器日志的最后 200 行写进测试日志，命令回 500 或超出资源限额的原因在那里查。`test-deno` 把 `identity.spec.ts` 原样打包，先用 `deno test`、再在 Edge Runtime 的 worker 里各跑一遍；CI 里它与 `test-integration` 一起跑，装的 Deno 是 2.1.4，与 Edge Runtime 镜像里的同一版本。

容量基准用同一镜像的临时 PostgreSQL，随版本数增长记录普通命令耗时、单次命令 WAL、工作台行与各行大小、工作台页（经只读投影读取，含各部分字节数）与版本历史页的体积，以及并发读取时写命令的等待；参数见 [脚本](scripts/workspace-growth-benchmark.mjs) 开头（`BENCH_SHARED=1` 先合并出 `BENCH_RECORDS` 条主干记录，`BENCH_COMMANDS` 选择要测的普通命令，`BENCH_BULK` 是每个测量点「上传一个改动多少条记录的版本」与「生成合并预览并合并这些改动」的改动条数，默认 100，结果在 `upload100Ms`、`candidateMerge100Ms` 与 `bulkChanges`），`BENCH_OUT` 指定结果文件，历次结果存于 [需求证据目录](https://github.com/aiao-io/aiao/tree/1196d0fb/rx-admin-template/requirements/plans/evidence/)：

```bash
NX_NO_CLOUD=true pnpm nx run rx-collaboration:benchmark-growth
```

这一项与上文「资源余量」的 `benchmark-edge` 在 CI 里由基准工作流 `.github/workflows/admin-benchmark.yml` 的 `collaboration` job 跑，手动触发时加 `-f job=collaboration` 就不起规模复测，两份报告在制品 `admin-collaboration-benchmark` 里。

数据库集成测试使用临时 Docker PostgreSQL（`supabase/postgres` 镜像），先按本机隔离栈里 Realtime v2.102.3 建出的定义装上 `realtime.messages`、`realtime.topic()` 与 `realtime.send()`（`server/realtime-fixture.ts`），再执行全部迁移，验证 RLS 矩阵、广播、并发头比较与事务失败回滚；读取以 authenticated 角色加 JWT 声明经与 PostgREST 等价的读取源（`server/pg-read.ts`）走浏览器同一个 `CollaborationReader`。三端浏览器测试的拓扑与生产一致：命令入口（默认 Node 协作服务，`edge` 模式为 Edge Function 容器）以专用角色直接连这一轮的一次性 Supabase 栈自己的 PostgreSQL（迁移、专用角色口令与初始化由测试服务以迁移所有者执行），浏览器经该栈的 PostgREST 读取、经它的 Realtime 收私有频道的广播与在线状态，身份按该栈的 HS256 共享密钥本地验签。隔离栈的数据库端口没有发布到宿主机，测试服务在本机开一个 TCP 端口，经 `docker exec … nc` 原样转发字节（只是传输）。验证码由 Auth 的管理测试接口生成，再由真实 `verifyOtp` 验证，因此不代表生产 SMTP 投递已验收。每个用例的工作台标识 随机，结束时删除本轮建的工作台的全部行与测试账号；一次性栈在运行结束时整栈删除（见上文）。

每次请求最多 4 MiB、单个分支最多 10000 条记录、单次最多 100 个版本、单个版本最多 10000 个单元。超限明确拒绝。这些是代码的硬上限；对外声明的合并规模是一次至多改动 5000 条记录，5001～10000 条不会被拒，只是不在声明之内（见[规模复测记录](https://github.com/aiao-io/aiao/blob/1196d0fb/rx-admin-template/requirements/plans/workbench-scale-verification.md#合并的总量上限)）。资产体量的记录改动一万条约 2.3 MiB，更宽的记录可能先撞到字节上限。Node 服务收完请求头最多等 10 秒、收完整个请求最多等 120 秒，超时返回 408 并断开连接；连接数上限、限流与 TLS 由部署环境的反向代理负责（Edge Function 由 Supabase 平台负责）。

命令只加载、锁定并写回它涉及的行，单条命令的耗时与 WAL 不随工作台的历史长度增长；回执保留 30 天并在写事务中按批清理。审计只追加、不改写，热表 `public.admin_audit` 按策略归档（ADMIN-US-217 AC#6）：迁移所有者执行 `nx run rx-collaboration:audit-archive`（读 `ADMIN_OWNER_DATABASE_URL`），`ADMIN_AUDIT_ARCHIVE_AFTER_DAYS`（正整数天数）与 `ADMIN_AUDIT_KEEP_LATEST`（每个工作台热表保留的最新条数，0 为一条不留）至少给一个，满足任一条件的事件按 `seq` 从旧到新、每批至多 `ADMIN_AUDIT_ARCHIVE_BATCH`（默认 5000）行移入 `admin_private.audit_archive`，直到一批不满。每批是一次 `admin_private.archive_audit()` 调用：同一条语句里删除再插入，每一列（含原 `seq`）原样保留，跳过被其他事务锁住的行，重跑幂等，可定期执行（例如 pg_cron 每天一次）；归档函数只授予迁移所有者，客户端与专用角色都不能调用。只读投影 `admin_audit_events` 合并两张表，游标按它查；分页与最近一窗经读取函数 `admin_audit_page()`：投影是 security_barrier 视图，排序与上限推不进 UNION ALL 的两支，经它分页每页都要读出游标之前的全部事件（部署预演在 5 万条审计上测得每页约 0.2 秒，随总量线性增长），读取函数让两张表各自按 `seq` 倒序、带上限地取再合并，每页读的行数只与页大小有关（`audit-archive.integration.spec.ts` 以 auto_explain 数出每页扫描的行数）。审计分页（含按变更请求、按线程筛选与游标）与最近一窗在归档前后读到相同的结果，审计总数（`audit_count`）不变。旧版前端只读热表，归档要在读这个投影的前端上线之后才启用。通知不修剪，按用户分页读取（工作台页只带最近 50 条与未读总数）；其余运维护栏由 [ADMIN-US-217](https://github.com/aiao-io/aiao/blob/1196d0fb/rx-admin-template/requirements/stories/collaboration/ADMIN-US-217-production-deployment-operations.md) 承接。

产品故事的状态与验收以 [状态总览](https://github.com/aiao-io/aiao/blob/1196d0fb/rx-admin-template/requirements/status-overview.md) 和各故事为准；[`collaboration-implementation.md`](https://github.com/aiao-io/aiao/blob/1196d0fb/rx-admin-template/requirements/plans/collaboration-implementation.md) 是首版实现与验收的历史记录，本包存在并不意味着所有 AC 已通过或功能已合入。
