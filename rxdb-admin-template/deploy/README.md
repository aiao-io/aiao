# 协作服务的部署与运维手册

本手册对应 [ADMIN-US-217](../requirements/stories/collaboration/ADMIN-US-217-production-deployment-operations.md)：迁移、协作命令入口（Supabase Edge Function）与三端静态产物的发布、回滚、监控、审计归档与密钥管理。

目前的全部证据来自**本机 Docker 上的本地预演栈**（`deploy/local/`，一套完整的自托管 Supabase，按生产步骤部署）。按 [D-12](../requirements/decisions.md#d-12验收环境用本地自托管-supabase)，这些结果就是 ADMIN-US-217 等故事的验收证据；第一次部署到托管 Supabase 时，按文末「上线前在真实环境要做的事」逐项复验，由 [ADMIN-US-270](../requirements/stories/collaboration/ADMIN-US-270-hosted-supabase-reverification.md) 承载。命令入口本身的行为（命令契约、身份、权限、Realtime）见[协作包 README](../packages/collaboration/README.md)。

## 最小部署面（ADMIN-US-267）

本机工作台库下线之后，三端应用没有可以脱离协作后端运行的页面：登录与全部数据都在共享工作台里。模板的最小部署面因此是**协作迁移加命令入口**——Supabase（Auth、PostgREST、Realtime）上执行产品迁移（`rxdb-admin-template/supabase/migrations/`）、部署协作命令入口（Edge Function），再发布三端静态产物；只发静态产物而不部署这两项时登录不进去。

## 1. 本地预演栈

```bash
pnpm nx run rxdb-admin-template:local-up                 # 起栈；第一次运行生成 deploy/local/.env.local（随机密钥）
pnpm nx run rxdb-admin-template:deploy-local             # 按生产顺序发布一次（会先执行 local-up）
pnpm nx run rxdb-admin-template:local-status             # 容器状态与 current / staged / 函数指向的发布
pnpm nx run rxdb-admin-template:local-down               # 停栈，保留数据卷与 .state/
pnpm nx run rxdb-admin-template:local-down -- --volumes  # 连数据卷与 .state/ 一起删（.env.local 保留）
pnpm nx run rxdb-admin-template:local-up -- --studio     # 另起 Studio（4503）
```

`deploy-local` 依赖 `local-up`，所以停栈之后一条 `pnpm nx run rxdb-admin-template:deploy-local` 就能把栈拉起并发布；`local-down -- --volumes` 之后再执行同一条命令即从零重建。看 Nx 目标的完整输出加 `--output-style=stream`。

本地开发（`pnpm nx dev rxdb-admin-template`，见[产品 README](../README.md#本地整套开发环境)）复用同一套栈：以 `local-up -- --studio` 起栈，再执行迁移、设专用角色口令、按同一稳定键初始化发布预演的工作台（一个部署只有这一个工作台，D-25）并预置测试账号，三端开发服务器（4206～4208）直连网关，命令经本机 Node 协作服务（8088）。网关 CORS 因此另外放行这三个开发来源。做 AC#1 等需要干净栈的验收前，先 `local-down -- --volumes`。

compose 项目名 `admin-template-local`：容器、网络与卷都带这个前缀，不与 CI 隔离栈（`rxdb-supabase-*`）或其他产品的栈共用任何资源。端口只发布到 `127.0.0.1`，本预演独占 4500～4529：

| 端口       | 服务                     | 生产对应                                                                               |
| ---------- | ------------------------ | -------------------------------------------------------------------------------------- |
| 4500       | Kong 网关                | `https://<ref>.supabase.co`（`/auth/v1`、`/rest/v1`、`/realtime/v1`、`/functions/v1`） |
| 4501       | PostgreSQL 直连          | 项目数据库的直连（5432），只给迁移所有者：迁移、设口令、初始化、归档与验收脚本         |
| 4502       | 本地收件服务（inbucket） | 真实的 SMTP 服务（staging 用真实邮箱）                                                 |
| 4503       | Studio（可选）           | Supabase 控制台                                                                        |
| 4504       | PgBouncer（transaction） | Supavisor transaction 模式（6543）                                                     |
| 4505       | 错误收集器               | 真正的监控服务（见第 6 节）                                                            |
| 4510～4512 | 三端当前版本             | React / Angular / Vue 的静态站点                                                       |
| 4513～4515 | 三端发布预览（staged）   | 静态托管的预览部署（切换前的健康检查对它做）                                           |
| 4520       | e2e 夹具服务             | 只在对部署地址跑 e2e 时由 Playwright 起                                                |

服务：`db`（supabase/postgres 17.6.1.136）、`auth`（GoTrue v2.189.0，SMTP 发往 `mail`）、`rest`（PostgREST v14.12，`max-rows` 1000）、`realtime`（v2.102.3）、`pooler`（PgBouncer 1.26.1，固定镜像摘要，与契约测试相同）、`functions`（supabase/edge-runtime v1.74.0，主服务按线上限额：每个请求 CPU 软限 1 秒、硬限 2 秒，内存 256 MB）、`collector`（同一个 edge-runtime 镜像跑的错误收集器）、`kong`（3.9.3）、`web`（nginx 1.28，三端静态站点）、`mail`（inbucket 3.0.3），可选 `studio` 与 `meta`。

身份用**非对称 JWT 签名密钥**（生产计划用它）：GoTrue 以 ES256 私钥签用户令牌，JWKS 公开在 `/auth/v1/.well-known/jwks.json`（网关上不要求 apikey，与托管一致）；PostgREST、Realtime 与命令入口都按 JWKS 验签，签发者 `http://127.0.0.1:4500/auth/v1`。anon / service role 两个 API key 是旧式的 HS256 长期令牌（同托管的旧版 API key），GoTrue 的 `JWT_KEYS` 另带一把只验签的对称密钥，PostgREST 与 Realtime 的 JWKS 也带它，JWKS 接口不公开这把对称密钥。access token 有效期 15 分钟。

### 状态目录 `deploy/local/.state/`（不进仓库）

| 路径                              | 内容                                                                                                                      |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `site/releases/<发布 ID>/`        | 一次发布的全部产物：`web/{react,angular,vue}`、`functions/admin-collaboration`（函数入口与 esbuild 产物）、`release.json` |
| `site/current`、`site/staged`     | 指向某个发布目录的相对符号链接：当前版本、正在发布的预览                                                                  |
| `site/functions`                  | 指向在线函数的链接（`releases/<发布 ID>/functions`），函数容器挂载它                                                      |
| `private/`（700）                 | 由 `.env.local` 生成的 Kong 声明式配置（含 API key）与 PgBouncer 口令文件                                                 |
| `monitor/errors.jsonl`            | 错误收集器收到的报告（已脱敏）                                                                                            |
| `deployments.jsonl`               | 发布记录：每次发布、失败与回滚一行                                                                                        |
| `acceptance.jsonl`、`acceptance/` | 对部署地址跑的 e2e 结果（与发布 ID 关联）与各验收脚本的结果                                                               |
| `stack.json`                      | 栈的非密钥信息：初始管理员账号与 ID                                                                                       |

## 2. 环境变量与密钥

服务端密钥**只来自部署环境**。本地预演里它就是 `deploy/local/.env.local`：`local-up` 第一次运行时用随机数生成，权限 600，被 `deploy/local/.gitignore` 忽略，已存在时绝不覆盖；仓库里只有不含任何值的 [`.env.example`](local/.env.example)。前端产物不含任何服务端密钥：三端在运行时经 `GET /collaboration-api/config` 取公开地址与 anon key。

| 变量                                                           | 用途                                                                     | 本地预演                          | 生产（托管 Supabase）                                                   |
| -------------------------------------------------------------- | ------------------------------------------------------------------------ | --------------------------------- | ----------------------------------------------------------------------- |
| `POSTGRES_PASSWORD`                                            | 数据库超级用户与 Supabase 内置角色的口令；迁移所有者连接 `postgres` 用它 | `.env.local`                      | 项目数据库口令（控制台），只在可信的部署环境里                          |
| `JWT_SECRET`                                                   | 旧式 HS256 共享密钥：签 anon / service role API key                      | `.env.local`                      | 托管项目的 JWT secret（迁到新 API key 后停用）                          |
| `ANON_KEY`                                                     | 公开 anon key：浏览器与命令入口的公开配置                                | `.env.local`                      | 控制台的 anon / publishable key                                         |
| `SERVICE_ROLE_KEY`                                             | service role key：初始化（向 Auth 确认初始管理员）、e2e 夹具             | `.env.local`                      | 控制台的 service role / secret key，只给部署与测试环境                  |
| `JWT_KEYS` / `JWT_JWKS`                                        | GoTrue 的 ES256 签名私钥；PostgREST 与 Realtime 校验用的公开 JWKS        | `.env.local`                      | 控制台启用非对称签名密钥即可，平台自管                                  |
| `REALTIME_DB_ENC_KEY`、`SECRET_KEY_BASE`、`PG_META_CRYPTO_KEY` | Realtime 与 Studio 的内部密钥                                            | `.env.local`                      | 平台自管                                                                |
| `ADMIN_SERVICE_PASSWORD`                                       | 协作专用角色 `admin_collaboration` 的口令（流水线第 2 步设置）           | `.env.local`                      | 部署环境的密钥，同时出现在函数密钥 `ADMIN_DATABASE_URL` 里              |
| `ADMIN_BOOTSTRAP_KEY`                                          | 初始化的稳定键（初始化幂等）                                             | `.env.local`                      | 部署环境的密钥                                                          |
| `ADMIN_OWNER_DATABASE_URL`                                     | 迁移所有者的连接：迁移、口令、初始化、归档                               | 由 `POSTGRES_PASSWORD` 拼出       | 直连或 session 模式的连接串，只在部署环境                               |
| `ADMIN_DATABASE_URL`                                           | 命令入口以专用角色连库                                                   | `pooler:6432`（compose 内）       | `supabase secrets set`：`admin_collaboration.<ref>@<Supavisor>:6543`    |
| `ADMIN_JWKS_URL` / `ADMIN_JWT_ISSUER`                          | 命令入口本地验签                                                         | `http://kong:8000/...` / 网关地址 | `https://<ref>.supabase.co/auth/v1/.well-known/jwks.json` / `…/auth/v1` |
| `ADMIN_ALLOWED_ORIGINS`                                        | 允许的工作台来源                                                         | 4510～4515                        | 三端的正式域名                                                          |
| `ADMIN_ERROR_REPORT_URL`                                       | 错误收集器地址（可选，见第 6 节）                                        | `http://collector:9000/ingest`    | 监控服务的 HTTP 接入地址（可能带它自己的密钥，按密钥对待）              |
| `ADMIN_RELEASE`                                                | 发布标识：出现在健康检查与错误报告里，不是密钥                           | 流水线重建函数容器时传入          | `supabase secrets set ADMIN_RELEASE=<发布 ID>`（随函数部署更新）        |

托管平台会给函数注入 `SUPABASE_SERVICE_ROLE_KEY` 与 `SUPABASE_DB_URL`；本地预演照样注入，命令入口从不读取它们（`runtime.spec.ts` 以环境访问记录证明）。

核对命令：`pnpm nx run rxdb-admin-template:env-check`——扫描当前发布的三端产物（`check-secrets` 的产物规则，再逐字节搜 `.env.local` 里每个密钥的原值）、函数产物与产品根里不被 git 忽略的全部文件；逐个容器读环境变量，确认密钥只在需要它的服务端容器里（以 `local-up -- --studio` 起栈时 meta、studio 容器同样核对，没带时它们不存在、跳过）、函数的连接串与密钥都来自部署环境、静态站点容器没有任何密钥；三端下发的公开配置只有地址与 anon key；`.env.local` 权限 600、被忽略且未被跟踪。仓库门禁仍是 `pnpm nx run rxdb-admin-template:secrets-check`。

## 3. 发布

```bash
pnpm nx run rxdb-admin-template:deploy-local --output-style=stream
```

[`scripts/deploy-local.mjs`](scripts/deploy-local.mjs) 按生产顺序执行 8 步，每一步都是仓库里的同一个命令：

| #   | 步骤              | 本地预演                                                                                                                                                          | 生产                                                                                                                       |
| --- | ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| 1   | 迁移              | `nx run admin-collaboration:migrate`（迁移所有者连接，全部文件按名执行，幂等）                                                                                    | 同一命令，或 `supabase db push`                                                                                            |
| 2   | 专用角色口令      | `nx run admin-collaboration:service-role`（`ADMIN_SERVICE_PASSWORD`，只发 SCRAM 校验值）                                                                          | 同一命令                                                                                                                   |
| 3   | 构建并部署函数    | `nx run admin-collaboration:build-edge`，产物拷进发布目录，函数链接指向它，以发布 ID 重建函数容器，等健康检查报出该 ID                                            | `build-edge` 后 `supabase secrets set ADMIN_RELEASE=<ID>`、`supabase functions deploy admin-collaboration --no-verify-jwt` |
| 4   | 初始化（幂等）    | `nx run admin-collaboration:bootstrap`（稳定键一致时返回既有工作台）                                                                                              | 同一命令                                                                                                                   |
| 5   | 构建三端产物      | 三个应用的 `build`                                                                                                                                                | 同一命令                                                                                                                   |
| 6   | 发布 release 目录 | 三端产物拷进 `releases/<发布 ID>/web/`，写 `release.json`（源码的 `git.commit`、迁移清单与各产物摘要），`staged` 指向它                                           | 上传到静态托管的新部署（不切流量）                                                                                         |
| 7   | 健康检查          | 函数 `/health`（数据库与 Auth、发布 ID）、Auth / REST / Realtime、三端预览：首页、前端路由、脚本、`/collaboration-api/config` 与 `/collaboration-api/health` 改写 | 对预览部署做同样的检查                                                                                                     |
| 8   | 原子切换 current  | 临时链接 rename 覆盖 `current`（POSIX 原子），再核对三端送出的就是本次发布的页面                                                                                  | 静态托管的「发布 / promote」                                                                                               |

**任一步失败即停止**：后面的步骤不执行；第 3 步已上线的新函数换回上一份产物（重建函数容器，等健康检查报出上一个发布 ID），第 6 步建的 `staged` 链接撤掉，线上仍是上一个发布。第 8 步切换之前失败时 `current` 从未改动；切换开始之后失败（rename、核对三端、撤 `staged`）时，这一步在切换前登记的补偿把 `current` 换回切换前的发布（先于上面两条补偿执行），`current` 与函数因此一起回到上一个发布，不会停在「新网页 + 旧函数」。迁移只向前、不回退（第 5 节）。

- **发布 ID**：`r<UTC 日期>-<时刻>-<提交前 7 位>`，例如 `r20261118-062816-121bbf2`；本地有未纳入 git 历史的改动时清单里 `git.dirty` 为 true。
- **发布记录** `.state/deployments.jsonl`：发布 ID、开始与结束时间、每一步的状态与耗时、失败的步骤与原因（是否注入）、补偿动作及结果、发布前后的 current 与函数、失败时线上是否回到发布前的状态（`restored`，补偿没做完时为 false，终端报错也会如实写明）、健康检查结果，不含任何密钥。
- **历史发布**：保留最近 5 个上线过的发布，当前、上一个在线与函数正在用的发布从不删除；失败的发布目录在下一次成功发布时删除。
- **失败注入**：`ADMIN_DEPLOY_FAIL_STEP=<N>` 让第 N 步在它的注入点失败（第 1～7 步在这一步的工作做完之后，第 8 步在 rename 之前）；第 8 步另有 rename 之后、核对三端之前的注入点：`ADMIN_DEPLOY_FAIL_STEP=8 ADMIN_DEPLOY_FAIL_POINT=switched`。`pnpm nx run rxdb-admin-template:failure-drill` 依次注入 1～8 步与 `8:switched`（`-- --steps 3,8:switched` 可指定），每次断言：非 0 退出、记录里是这一步、后面的步骤都跳过、补偿成功、`current` 不变、`staged` 已撤、函数健康检查报出旧发布、三端仍送出旧发布的页面；`8:switched` 另断言第 8 步登记的补偿把 `current` 换回了旧发布。
- 静态站点把 `/collaboration-api/*` 改写到函数（nginx：`/functions/v1/admin-collaboration/$1`，与 Netlify 的 `/collaboration-api/* <函数地址>/:splat 200` 相同），请求体上限放宽到 5 MiB（命令上限 4 MiB；Netlify 等托管的代理有自己的上限，要确认）。

## 4. 回滚

```bash
pnpm nx run rxdb-admin-template:rollback-local                       # 回到当前发布之前最近一次上线的发布
pnpm nx run rxdb-admin-template:rollback-local -- --to <发布 ID>    # 回到指定发布
```

[`scripts/rollback-local.mjs`](scripts/rollback-local.mjs)：

1. 定目标（发布记录里当前之前最近一次上线的发布，或 `--to`），目标的发布目录与清单必须还在；
2. **函数回到目标发布的产物**：函数链接指向它，以它的发布 ID 重建函数容器，等健康检查报出目标 ID（生产：用目标发布里保存的 `dist/collaboration.js` 重新 `supabase functions deploy`，并 `supabase secrets set ADMIN_RELEASE=<目标 ID>`）；
3. **三端切回**：`current` 原子地指向目标发布，核对三端送出目标发布的页面（生产：静态托管回滚到上一个部署）；
4. **迁移不回退**：列出当前发布有、目标发布没有的迁移，以及 [`migrations.json`](migrations.json) 里它们的回滚与前向修复说明；
5. 健康检查通过后写发布记录（`result: rolled_back`）。

工作台的数据（主干、分支、变更请求与审计）都在数据库里，回滚应用不动它们。前提是每个迁移对上一版代码兼容（只增不删、不改语义）；做不到的迁移必须拆成「先加、再切代码、最后删」几次发布。

分支的可变状态（`202612050253_branch_states`，ADMIN-US-253）是一处有保留的兼容：函数回到上一版之后，旧引擎不读状态表，已归档、已删除的分支会重新接受上传、送审与重开，改过名的分支在命令结果与审计里显示登记时的名称；状态表与触发器照常保留（旧引擎新建的分支照样得到状态行），回到新版后归档与删除继续生效。ADMIN-US-217 复验回滚时按这一条核对。

命令入口与三端前端必须一起回滚（上面第 2、3 步）：服务端的报错以中文原文经 HTTP 交给前端，由前端的词条目录翻译成界面语言，只回滚命令入口或只回滚前端会让报错文案错位（ADMIN-US-228）。

**演练**：`pnpm nx run rxdb-admin-template:rollback-drill` 在发布 A 上合并一条记录，发布新版 B 并在 B 上再合并一条，回滚到 A，断言函数与三端都回到 A、主干头 / 修订号 / 审计总数 / 主干记录与回滚前完全相同，在 A 上再合并第三条照常成功，最后对三端各跑一遍浏览器冒烟（`e2e/deployed-smoke.spec.ts`：登录、打开演练工作台，三条记录都在主干里）。

### 各迁移的回滚说明

完整内容（含 SQL）在 [`migrations.json`](migrations.json)，新增迁移必须在那里登记，`deploy-test` 核对每个迁移文件都有完整的说明：

| 迁移                                 | 能否回滚       | 对数据的影响                                                                                                       | 前向修复                                                        |
| ------------------------------------ | -------------- | ------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------- |
| `202611160001_collaboration`         | 否             | 首版结构，删除即丢失全部协作数据                                                                                   | 新的幂等迁移                                                    |
| `202611170001_commit_store`          | 否             | 版本历史与主干记录在这些表里                                                                                       | 新迁移（版本表 `commits` 此后由 202611180002 改成交换格式）     |
| `202611170002_workspace_tables`      | 否             | 拆出的表承载全部协作状态                                                                                           | 新迁移                                                          |
| `202611170003_schema_manifests`      | 否             | 键索引可重建；清单只追加                                                                                           | 部署时 `schema-register` 登记更高版本（同时重建键索引）         |
| `202611170004_supabase_native`       | 可以           | 投影与函数不存数据；回滚会让当前前端的读取失败                                                                     | `CREATE OR REPLACE` 后重跑                                      |
| `202611180001_service_role`          | 可以           | 不存数据；收回授权会让命令入口全部失败                                                                             | 补 `GRANT` 的新迁移；口令泄露时第 2 步换口令并更新函数密钥      |
| `202611180002_exchange_commits`      | 否             | 在旧结构上执行会清空协作数据；新结构上重跑不改数据                                                                 | 新迁移；部署前确认目标库已是新结构，否则先备份                  |
| `202611180003_audit_archive`         | 可以           | 只新增对象；撤销前先把归档按原 seq 移回热表，否则丢失已归档的审计（投影与分页函数自 202612060259 起归那里）        | 调整归档策略；函数有误时 `CREATE OR REPLACE`                    |
| `202611290001_rxdb_caller_grants`    | 可以           | 不存数据；删除后工作台库连接报配置错误、工作台的分支打不开                                                         | `CREATE OR REPLACE` 后重跑                                      |
| `202612040253_branch_overview`       | 可以           | 只新增分支页的概览读取函数，不改数据                                                                               | `CREATE OR REPLACE` 后重跑                                      |
| `202612050253_branch_states`         | 可以（通常不） | 新增分支状态表并回填；函数回到上一版后旧引擎不读状态表，已归档、已删除的分支重新接受上传、送审与重开               | 幂等重跑；投影只追加列                                          |
| `202612060259_audit_log`             | 否（正文清除） | 存量评论类审计的正文一次删去、不能恢复；审计筛选索引、投影与分页函数排除存量的订阅与已读，分页函数换成带筛选的签名 | `CREATE OR REPLACE` 后重跑；改参数表先删旧签名                  |
| `202612120279_read_only_projections` | 可以（通常不） | 不改数据；撤销之后投影的写入又只靠表权限挡住                                                                       | `CREATE OR REPLACE` 后重跑；漏挂的视图补调 `guard_projection()` |

## 5. 迁移

### 数据模式升级（ADMIN-US-246 步骤三）

数据模式只由部署登记：命令入口上的 `schema` 命令一律拒绝（含管理员）。发布流水线第 4 步在初始化之后先演练、再登记，执行者是部署身份 `deploy:<发布 ID>`：

- `pnpm nx run admin-collaboration:schema-dry-run`：按新清单核对主干的全部记录，整笔回滚、什么都不写；报告写明会升级（`upgradable`）、已是最新（`current`）或不能升级（`rejected`，带前 100 条违规与总数）。不能升级或编号相同而内容不同时退出非零，流水线停在这一步，第 3 步已上线的函数换回上一份产物，current 不动，工作台的数据模式不变。
- `pnpm nx run admin-collaboration:schema-register`：同一事务里升到新编号、重建键索引并留一条审计；同一发布重跑时已是最新，不再写审计。
- 环境变量：`ADMIN_OWNER_DATABASE_URL`、`ADMIN_SCHEMA_FILE`、`ADMIN_TEAM_ID`、`ADMIN_APP_ID`、`ADMIN_RELEASE_ID`。
- 回滚：数据模式只追加，登记之后不回退编号；回滚应用版本时旧版本应用看到工作台编号比内置的高，按「应用有更新、刷新页面后可用」只读（ADMIN-US-246 AC#6、AC#7），由部署方发布兼容新编号的版本恢复写入。

迁移按文件名顺序执行，每个文件自带事务且幂等。`pnpm nx run rxdb-admin-template:migration-check`（AC#1）在**干净的**栈上连续执行两次：第一次之后导出整库结构（`pg_dump --schema-only`，含 RLS 策略、授权、函数与 Realtime publication；去掉 Realtime 按天自建的消息分区），写入一份数据，第二次之后再导出，断言第二次不报错、两次导出逐字节相同、目录查询（RLS 开关、策略、表与列授权、函数、publication 成员、专用角色属性）相同、数据摘要不变；另核对产品表全部开着 RLS、都不在 `supabase_realtime` publication 里（失效通知走 Broadcast）、`realtime.messages` 上恰好两条频道策略、`public` 里每个 `admin_*` 视图恰好有一个生效的拒写触发器（`readOnlyGuardOnEveryProjection`，失败时列出视图名，见下文「只读投影与误授权」）。干净栈的做法：

```bash
pnpm nx run rxdb-admin-template:local-down -- --volumes
pnpm nx run rxdb-admin-template:local-up
pnpm nx run rxdb-admin-template:migration-check
```

结果目录里的 `product-schema.sql` 只含产品对象（`public`、`admin_private` 与 `realtime.messages` 上的策略），可以拿真实项目的同一份导出与它比对，发现结构漂移。

### 只读投影与误授权（ADMIN-US-279）

浏览器读协作数据经 `public` 里的 `admin_*` 只读投影。投影以属主身份读 `admin_private` 的表，大半按 PostgreSQL 的规则本可以直接更新；迁移 `202612120279_read_only_projections.sql` 给每个投影挂上拒写触发器 `reject_write`（`INSTEAD OF INSERT OR UPDATE OR DELETE`，按行），插入、更新、删除一律以权限错误拒绝：SQLSTATE `42501`，消息 `admin projections are read-only`，经 PostgREST 是 403（访客 401）。所以**投影只读不依赖表权限**：即使有人对 `public` 整库授权，登录账号与访客也改不了成员、邀请、审核与通知。五张产品表（`shared_records`、`admin_shared`、`admin_changes`、`admin_audit`、`admin_workspace_versions`）不是视图，由行级安全守住：只有读策略，插入被拒，更新与删除命中 0 行。引擎以专用角色直接写私有表，不经投影，不受影响。

- **误授权的来源**：平台的系统表脚本 `docker/sql/01-rxdb-system-tables.sql` 末尾对 `public` 里已有的表与视图整库 `GRANT ALL`。空库上它先于产品迁移执行，没有影响；**不要对已有的 Admin 库执行它**。排障时的手工 `GRANT` 同理。
- **误授权之后的恢复办法**：重跑产品迁移（`pnpm nx run admin-collaboration:migrate`，迁移所有者连接，即发布流水线第 1 步）。各迁移对投影与产品表的 `REVOKE` 把放开的表权限收回；拒写触发器期间一直在，收回之前也写不进去。这只管产品自己的对象：平台的系统表脚本同时关掉平台日志表、分支表与远端身份表的行级安全，拒写触发器管不到它们；库上装了平台的日志函数脚本（`docker/sql/02-rxdb-sync-functions.sql` 等，ADMIN-US-281）时，要先重跑平台的生产权限脚本，顺序与数据比对见 ADMIN-US-281 AC#6。
- **新增投影**：新建或先删后建一个 `admin_*` 视图的迁移，要在同一个迁移末尾调用 `SELECT admin_private.guard_projection('public.<视图>')`。`CREATE OR REPLACE VIEW` 不丢触发器；先删后建会丢。迁移核对读 `admin_private.unguarded_projections()`，有漏挂的视图就失败并列出视图名。
- **验收**：`pnpm nx run rxdb-admin-template-fullstack-e2e:e2e:guard` 新起一个只装产品迁移的一次性 Supabase 栈（与三端全栈用例同一个入口脚本，跑完整栈 `down -v`，不碰本地预演栈），由角色夹具建工作台与五个角色账号，管理员与只读成员以真实验证码会话登录；以迁移所有者模拟误授权（只发上面那几条 `GRANT`，不执行平台脚本本身），经网关的 PostgREST 以只读成员与访客对每个投影与五张产品表各发插入、更新、删除，断言全部被拒或命中 0 行、只读成员改不了自己与管理员的成员行、授权函数仍只给 read、`admin_private` 与产品表的内容摘要不变；最后按上面的恢复办法重跑全部产品迁移，核对 `anon`、`authenticated` 对投影与产品表已没有写权限。它对整个栈做误授权，所以只在自己的入口里跑，不与浏览器用例同栈并行。数据库层的同一套矩阵在协作包的 `read-only-projections.integration.spec.ts`（`admin-collaboration:test-integration`）。

### 工作台的配额与份额（ADMIN-US-248）

命令入口启动时读取并校验四个可选变量（\`server/config.ts\` 的 \`quotaSettings()\`），取值必须是十进制正整数，不合法时入口启动即报配置错误并指出变量名；
没有给出（或为空串）时取下表的默认值：

| 变量                               | 含义                                                                 | 默认值              |
| ---------------------------------- | -------------------------------------------------------------------- | ------------------- |
| \`ADMIN_QUOTA_MAIN_VERSIONS\`      | 主干版本数配额                                                       | 50000               |
| \`ADMIN_QUOTA_STORAGE_BYTES\`      | 存储配额（字节）                                                     | 1073741824（1 GiB） |
| \`ADMIN_QUOTA_MEMBER_SHARE\`       | 每名成员的分支用量份额，占两项配额的百分比（1～100）                 | 20                  |
| \`ADMIN_FIRST_LOAD_HINT_VERSIONS\` | 主干版本数超过它时，「用量与配额」页提示新设备首次进入要下载全部历史 | 10000               |

单个工作台的覆盖值由部署命令设置：\`ADMIN_QUOTA_MAIN_VERSIONS\`、\`ADMIN_QUOTA_STORAGE_BYTES\` 给出新值（空即回到默认值）后运行
\`pnpm nx run admin-collaboration:set-quota\`（迁移所有者连接，需要 \`ADMIN_TEAM_ID\`、\`ADMIN_APP_ID\`，可选 \`ADMIN_RELEASE_ID\`），审计里执行者显示为「部署方」。
配额到顶之后的出路只有部署者提高配额：管理员与成员都改不了，也不能删除版本。提高之前先在更大的规模上复跑规模基准；目标规模复测（AC#1）尚未完成，
对外声明支持的规模以达标档为准。

## 6. 健康检查与监控

**健康检查**：Node 入口与 Edge Function 都提供 `GET /health`（不要求令牌；经静态站点是 `/collaboration-api/health`）。并行探测数据库（以命令入口自己的连接池、专用角色读一行治理表：连通、认证与授权都在其中）与 Auth（带公开 key 访问 `<SUPABASE_URL>/auth/v1/health`），每项 3 秒时限：

```json
{
  "checks": { "database": { "status": "ok", "latencyMs": 16 }, "auth": { "status": "ok", "latencyMs": 4 } },
  "entry": "edge",
  "release": "r20261118-062816-121bbf2",
  "status": "ok"
}
```

全部可用回 200，任一不可用回 503，并给出该项的 `reason`（`timeout` / `error` / `status`）与可公开的 `code`（SQLSTATE、系统错误码或 HTTP 状态）；不带连接串、密钥、令牌或错误原文。

**错误监控**：命令入口里的未处理错误（请求处理中抛出的非业务错误，回 500 `internal`）与连接池里空闲连接的错误交给可插拔的上报器（`packages/collaboration/src/server/monitor.ts`）：

- 控制台上报器总是开着：每条一行 `ADMIN_ERROR <JSON>`，写进函数日志 / Node 进程的标准错误，由平台的日志汇收集；
- 配置了 `ADMIN_ERROR_REPORT_URL` 时另发 HTTP 收集器（JSON POST，2 秒超时；投递失败只记一行 `ADMIN_ERROR_DELIVERY_FAILED <原因>`，不带收集器地址）。本地预演发给 `collector`（4505，`GET /events` 读回），生产换成真正的监控服务；
- 报告只带时刻、入口、发布 ID、来源（请求或连接池）、请求的方法与路径（不含查询串、请求头与请求体）、错误名、消息、SQLSTATE、详情与堆栈，**全部先脱敏**：JWT（access token 与 API key）、`Bearer` / `Basic` 凭据、`sb_secret_` / `sb_publishable_` key、URL 里的口令、`token` / `password` / `secret` / `apikey` / `otp` 等键值、邮箱（含受邀邮箱）、32 位以上的十六进制串（令牌摘要）与 6～10 位数字（验证码）；保留 UUID 标识、SQLSTATE 与压缩产物里的堆栈行列号。SQL 文本与绑定参数从不进入报告。单测见 `monitor.spec.ts`。

**演练**：`pnpm nx run rxdb-admin-template:monitor-drill`——健康检查（直连网关与经三端改写）、停连接池与停 Auth 时的 503 与恢复、以迁移所有者临时装一个让邀请写入抛出「带受邀邮箱、6 位数字与令牌形状串」异常的触发器，再以真实会话发邀请、以受邀人的会话发拒绝邀请（请求体带明文邀请令牌，ADMIN-US-245）：断言各是 500 `internal`、收集器与函数日志各有这两次报告、发布 ID 与路径正确、任何地方都不含 access token、验证码、受邀邮箱、明文邀请令牌与它的摘要和密钥原值，最后删掉触发器。

其余要监控的（生产）：Realtime 的 `realtime.send` WARNING（它不抛错，客户端靠修订号跳号补齐）、`realtime.messages` 的分区清理、Supavisor 的排队与连接数、Edge Function 的 546 / 503 比例与 CPU 时间、PostgREST 的 5xx。

## 7. 审计归档与保留期

- **回执**保留 30 天：期内用原操作 ID 重试返回原结果；过期回执由之后的写事务顺手清理（每个写事务至多 20 条，最旧的先清），过期后同一 ID 按新请求裁决。
- **通知**不修剪，按用户分页读取（工作台页只带最近 50 条与未读总数）。
- **审计归档**（迁移 `202611180003_audit_archive.sql`）：热表 `public.admin_audit` 里满足策略的事件由迁移所有者分批移入归档表 `admin_private.audit_archive`（每列原样保留，含原 seq），只读投影 `public.admin_audit_events` 合并两张表（审计游标按它查），分页与最近一窗经读取函数 `public.admin_audit_page()`：两张表各自按 seq 倒序、带上限地取再合并，每页读的行数只与页大小有关。审计分页、最近一窗与按变更请求 / 线程筛选照常读得到归档的事件，审计总数不变。投影与读取函数自 `202612060259_audit_log.sql`（ADMIN-US-259）起在那里定义：审计页按类别（展开成动作名，至多 32 个）与操作者筛选，筛选在服务端执行，两张表各有按动作、按操作者、按操作者加动作的索引，按动作筛选时每个动作各自带上限地取再合并，每页读的行数只与页大小和所选动作数有关；读取函数与投影都不返回升级前写下的订阅与标记通知已读（两张表的部分索引不含它们，不带筛选与只按操作者时沿部分索引读）；热表 `public.admin_audit` 的行级策略 `admin_audit_read` 在成员资格之外同样排除这两种动作（迁移 `202612100259_audit_hot_read_policy.sql`；策略的创建语句从 `202611160001` 移到那里，整套按名称顺序或倒序重跑都停在同一条），登录成员直接读热表也读不到热表里的这些存量行。自 ADMIN-US-259 步骤三起审计详情按命令的白名单收录（`src/server/audit-details.ts`），不收评论正文、说明、令牌摘要、邮箱、版本内容、数据模式清单与冲突选择，人只记写入时算出的脱敏邮箱；同一条迁移把存量发起讨论、回复与编辑评论事件详情里的正文删去（两张表，只删 `details.body` 一个键，不能恢复，这条迁移因此记为不可回滚）。集成测试以 auto_explain 数每页读的行数（被过滤掉的行一并计入），带统计信息时游标经投影按主键查。（预演发现：直接经 security_barrier 投影分页时排序与上限推不进 UNION ALL 的两支，5 万条审计每页约 0.2 秒并随总量线性增长，因此改走读取函数；集成测试以 auto_explain 数出每页扫描的行数不超过两页。）策略二选一或同时给出，满足任一条件即归档：

  ```bash
  ADMIN_OWNER_DATABASE_URL=… ADMIN_AUDIT_ARCHIVE_AFTER_DAYS=90 ADMIN_AUDIT_KEEP_LATEST=20000 \
    pnpm nx run admin-collaboration:audit-archive
  ```

  每批至多 `ADMIN_AUDIT_ARCHIVE_BATCH`（默认 5000）行、一个短事务，重复到一批不满为止，重跑幂等。生产可在 Supabase 上用 pg_cron 定期执行同一个函数：`SELECT cron.schedule('admin-audit-archive', '17 3 * * *', $$SELECT admin_private.archive_audit(interval '90 days', 20000, 5000)$$);`（一次调用一批；积压时按批多跑几次）。上一版前端只读热表，**归档要在读 `admin_audit_events` 的前端上线之后再启用**。

`pnpm nx run rxdb-admin-template:retention-check`（AC#6）在一个工作台里写入预设规模（回执 2 万条在保留期内、5 千条已过期，审计 5 万条分布在 180 天，通知 1 万条；可用 `RETENTION_*` 环境变量调整），测普通命令（发评论、标记已读、订阅，各 100 次）经网关的 p95 耗时（预算 50 ms，另记中位数与最大值）与工作台页经 PostgREST 的体积（预算 50 KB），验证保留期内重试返回原结果、超期按新请求裁决、过期回执被清理，再按策略归档并断言归档前后全部审计分页、最近一窗与按变更请求筛选逐条相同，归档后再测一次。

## 8. 验收脚本一览

| AC  | 命令                                                                                             | 内容                                                                                                             |
| --- | ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| 1   | `rxdb-admin-template:migration-check`                                                            | 干净栈上迁移两次，结构导出与数据不变                                                                             |
| 2   | `rxdb-admin-template:deploy-local`、`failure-drill`                                              | 8 步发布；逐步注入失败，current 与函数都保持上一版                                                               |
| 3   | `rxdb-admin-template:env-check`、`secrets-check`                                                 | 产物、仓库与容器环境里的密钥                                                                                     |
| 4   | `rxdb-admin-template:e2e-local -- --otp 20`                                                      | 三端各一遍：真实发信（本地收件服务）、登录、验证码 20 秒过期后被拒、重新请求可用                                 |
| 5   | `rxdb-admin-template:e2e-local -- --project react --project angular --project vue --project rls` | 三端协作 e2e 打部署地址，加 PostgREST / Realtime 层的 RLS 矩阵，结果与发布 ID 一起记进 `.state/acceptance.jsonl` |
| 6   | `rxdb-admin-template:retention-check`                                                            | 预设规模下的命令耗时、工作台页体积、幂等重试与审计归档                                                           |
| 7   | `rxdb-admin-template:monitor-drill`                                                              | 健康检查、依赖不可用、未处理错误的脱敏上报                                                                       |
| 8   | `rxdb-admin-template:rollback-drill`                                                             | 发布新版 → 回滚 → 主干数据不丢、e2e 冒烟                                                                         |

对部署地址跑 e2e 用协作包的「已部署目标」模式（`ADMIN_E2E_TARGET=deployed`，`admin-collaboration:e2e-deployed`）：三端打部署出的前端地址，不起 `browser-server.mjs`，只起 `scripts/deployed-fixtures.mjs`——账号与验证码经部署栈的 Auth 管理接口（service key），工作台经初始化步骤（迁移所有者连接），邀请经部署出的命令入口、令牌来自真实的验证码登录。service key 与所有者连接只在测试侧，由运行环境给出（`ADMIN_E2E_SUPABASE_URL`、`ADMIN_E2E_ANON_KEY`、`ADMIN_E2E_SERVICE_KEY`、`ADMIN_E2E_OWNER_DATABASE_URL`、`ADMIN_E2E_COMMANDS_URL`、`ADMIN_E2E_WEB_URLS`、`ADMIN_E2E_FIXTURES_PORT`）；对 staging 跑时由 CI 的密钥提供同样的变量。

`pnpm nx run rxdb-admin-template:collect-evidence` 把 `.state/` 里各项最近一次的结果写成可以入库的 JSON（每个 AC 一份），写完逐字节搜 `.env.local` 里的每个密钥，出现任何一个就删掉输出并报错。输出目录默认 `evidence/local-preview-<日期>/`，可用 `-- --out <目录>` 指定：目录不存在或为空就直接写；非空时只有在 `evidence/` 之下并加 `--force` 才先清空再写（所以同一天重跑要加 `--force`，已入库的证据不会被静默抹掉）；`evidence/` 之外的非空目录（包括拼错的 `--out`）一律报错退出、不删任何东西，`--out` 缺值也报错。

### 本地预演证据（2026-11-18）

文件在 [`evidence/local-preview-2026-11-18/`](evidence/local-preview-2026-11-18/)。发布：A `r20261118-065714-121bbf2`、B `r20261118-075128-3ab4041`、最终 C `r20261118-080053-3ab4041`（B、C 的发布记录里 `git.platformChanges` 为空：构建时平台包没有未纳入 git 历史的改动；A 发布时还没有记录这一项）。

| AC  | 结果                                                                                                                                                                                                                                                                                             |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | 干净栈上两次迁移：第二次不报错，整库结构导出（7454 行）与产品导出逐字节相同，目录与数据摘要不变；23 张产品表全开 RLS，publication 里没有产品表，`realtime.messages` 两条策略。首轮预演发现第二次迁移后 `admin_private` 的 ACL 顺序变化，已在 `202611180001` 先收回再授予修复（集成用例先红后绿） |
| 2   | A、B、C 三次发布 8 步全部成功；以 A 为线上依次注入第 1～8 步失败：每次都停在该步、后面的步骤全部跳过、补偿成功，`current` 与函数仍是 A，三端仍送出 A 的页面                                                                                                                                      |
| 3   | 发布 C 的 82 个产物文件、543 个不被 git 忽略的仓库文件、12 个密钥原值：零命中；密钥只在需要它的容器里，函数的连接串与身份设置来自部署环境，三端下发的公开配置只有地址与 anon key；`.env.local` 600、被忽略、未跟踪                                                                               |
| 4   | 三端各 1 例通过：本地收件服务收到验证码邮件并登录；有效期调成 20 秒，过期的码被拒、重新请求的码可用                                                                                                                                                                                              |
| 5   | 发布 C：三端协作 e2e 54 例 + PostgREST / Realtime 层 RLS 矩阵 1 例，55/55。发布 A 上的一轮 54/55（Angular 的 Presence 用例登录超过 5 秒断言窗口，截图显示随后已登录，单独重跑通过）                                                                                                              |
| 6   | 回执 2 万（保留期内）+ 5 千（过期）、审计 5 万、通知 1 万：普通命令服务端耗时 p95 9.6～29.1 ms（端到端 13.4～36.7 ms，预算 50 ms），工作台页约 10 KB（预算 50 KB）；29 天前的回执重试返回原结果、31 天前的按新请求裁决；归档 30308 条后全部 50308 条审计逐页相同，翻完全部约 5～9 秒             |
| 7   | 健康检查 200（直连与经三端改写）；停连接池、停 Auth 分别报 503 与对应组件，恢复后 200；人为触发的未处理错误回 500 `internal`，收集器与函数日志各一条报告，邮箱、6 位数字与令牌都已替换，任何地方不含 access token、验证码、受邀邮箱与密钥原值                                                    |
| 8   | A 上合并一条 → 发布 B 并合并第二条 → 回滚到 A：函数与三端回到 A，主干头、修订号、审计总数与主干记录与回滚前完全相同，在 A 上合并第三条成功，三端浏览器冒烟 3/3                                                                                                                                   |

### 本地预演复验（2026-11-29）

文件在 [`evidence/local-preview-2026-11-29/`](evidence/local-preview-2026-11-29/)。从零建栈（没有数据卷与 `.state/`），复验 11-18 之后合入的 ADMIN-US-221～224，含新迁移 `202611290001_rxdb_caller_grants.sql`。发布：A `r20261129-062347-de83d51`，回滚演练里的 B `r20261129-063901-de83d51`。

| AC  | 结果                                                                                                                                                                                                                                                             |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | 干净栈上两次迁移，九项核对全部通过（两次导出逐字节相同、目录与数据不变、产品表全开 RLS、publication 里没有产品表、`realtime.messages` 两条策略、专用角色受限）；目录快照的产品函数补上了工作台库的授权快照来源 `public.rxdb_caller_grants()`，定义与授权逐项比对 |
| 2   | A 八步发布成功；以 A 为线上依次注入第 1～8 步失败，每一步 8 项断言全部通过：停在该步、后面跳过、补偿成功，`current` 与函数仍是 A，三端仍送出 A 的页面                                                                                                            |
| 3   | `env-check` 与 `secrets-check` 通过：产物、仓库与容器环境里零命中，三端下发的公开配置只有地址与 anon key                                                                                                                                                         |
| 4   | 三端各 1 例通过：本地收件服务收到验证码并登录，有效期 20 秒，过期的码被拒、重新请求的码可用                                                                                                                                                                      |
| 5   | A 上三端协作 e2e 60 例（含 ADMIN-US-224 的授权快照两组：连接只调授权函数、降权锁定、授权未知与离线沿用）+ RLS 矩阵 1 例，61/61                                                                                                                                   |
| 6   | 同一规模（回执 2 万 + 过期 5 千、审计 5 万、通知 1 万）：普通命令服务端 p95 6.0～9.0 ms（端到端 11.0～16.0 ms，预算 50 ms），工作台页约 10 KB（预算 50 KB）；保留期内重试返回原结果、过期按新请求裁决；归档 30308 条后 50308 条审计逐页相同                      |
| 7   | 健康检查 200；停连接池、停 Auth 分别报 503 与对应组件，恢复后 200；未处理错误回 500 `internal`，收集器与函数日志各一条，已脱敏，不含令牌、验证码、受邀邮箱与密钥原值                                                                                             |
| 8   | A 上合并 → 发布 B 并合并 → 回滚到 A：主干数据与回滚前相同、两次合并都在，回滚后在 A 上继续写入成功，三端冒烟 3/3                                                                                                                                                 |

与 11-18 的差距相同，见下一节与「上线前在真实环境要做的事」。

## 9. 与真实 Supabase 云的差异

| 方面       | 本地预演                                                                                        | 真实环境要确认的                                                                                                      |
| ---------- | ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| 连接池     | PgBouncer 1.26.1 transaction 模式（同样的约束：无会话状态、不转发启动参数、无跨事务预编译语句） | Supavisor transaction 模式（6543）：用户名 `admin_collaboration.<ref>`、SSL 与 CA、排队上限与池大小                   |
| 函数运行时 | edge-runtime v1.74.0 容器，主服务按线上限额起 worker                                            | 托管的冷启动、CPU 计量与 worker 回收；`supabase functions deploy` 的生效时间（发布期间新旧函数并存）                  |
| 函数部署   | 函数链接换到新产物后重建容器                                                                    | 部署即在线，没有预览：第 3 步之后到第 8 步之间，新函数已经对旧前端服务（迁移与命令契约须向后兼容）                    |
| 邮件       | inbucket（本地收件服务，不是真实邮箱），自定义验证码模板经 HTTP 读取                            | 真实 SMTP 服务、发件域名（SPF / DKIM）、Email Templates 填 `deploy/local/templates/*.html` 的内容、速率限制           |
| 速率限制   | 为了 e2e 放宽了 GoTrue 的验证与发信速率                                                         | 托管默认值；对 staging 跑 e2e 前评估是否要调高或减少登录次数                                                          |
| 域名与 TLS | `http://127.0.0.1`，没有 TLS                                                                    | 正式域名、证书、HSTS；`ADMIN_ALLOWED_ORIGINS`、Auth 的 Site URL / Redirect URLs；CSP                                  |
| 静态站点   | nginx，`current` 链接原子切换，`/collaboration-api/*` 反向代理                                  | 托管的改写规则、请求体上限（≥ 4 MiB）与超时、预览部署与 promote、缓存策略                                             |
| 身份       | GoTrue 以 ES256 私钥签发，JWKS 经网关公开                                                       | 控制台启用非对称签名密钥、密钥轮换（命令入口遇到未知 kid 至多每 30 秒重取一次 JWKS）、access token 有效期 10～15 分钟 |
| Realtime   | 自托管租户 `realtime-dev`，没有开「只允许私有频道」                                             | 评估开启「只允许私有频道」；`realtime.messages` 分区清理                                                              |
| PostgREST  | `max-rows` 1000                                                                                 | `db-max-rows` ≥ 500                                                                                                   |
| 备份       | 无                                                                                              | 每日备份 / PITR；`202611180002` 之类不可回滚的迁移执行前先备份                                                        |
| 监控       | 控制台日志 + 本地 HTTP 收集器                                                                   | 接入真正的监控服务与告警（错误率、503 / 546、健康检查）                                                               |

## 10. 上线前在真实环境要做的事

1. 建 staging 与 production 两个 Supabase 项目，启用非对称 JWT 签名密钥，access token 有效期设为 10～15 分钟，`db-max-rows` ≥ 500，配置真实 SMTP 与验证码模板，评估 Realtime「只允许私有频道」。
2. 把本手册的 8 步接进真实的发布流水线（CI 里执行同样的 Nx 命令，静态托管用预览部署 + promote 实现第 6～8 步），发布记录写到 CI 的制品或发布系统里。
3. 在干净的 staging 项目上按发布顺序执行两次产品迁移并比对结构导出。按迁移文件及其 SHA-256 核对所用基线。`6d0adf143` 上的 CI 预演已验证 30 个迁移（含 ADMIN-US-279 的拒写触发器）。[产品结构快照](evidence/local-preview-2026-12-12/ac1-product-schema.sql) · [迁移清单与验收摘要](evidence/local-preview-2026-12-12/ac1-migration-check.json) · [CI 发布验收](https://github.com/aiao-io/rxdb/actions/runs/48925096433)

   将 `ADMIN_OWNER_DATABASE_URL` 和 `pg_dump` 的连接参数都指向该 staging 项目。使用结构快照头部所列版本的 `pg_dump`，从仓库根执行下列比对。输出字段 `secondMatchesFirst` 和 `firstMatchesBaseline` 分别对应二次迁移与仓库基线的结构一致性。

   ```bash
   admin_migration_exports=$(mktemp -d)
   for admin_migration_round in first second; do
     pnpm nx run admin-collaboration:migrate || exit 1
     mkdir "$admin_migration_exports/$admin_migration_round"
     pg_dump --schema-only --schema=public --schema=admin_private \
       > "$admin_migration_exports/$admin_migration_round/schemas.sql" || exit 1
     pg_dump --schema-only --table=realtime.messages \
       > "$admin_migration_exports/$admin_migration_round/realtime.sql" || exit 1
   done
   pnpm nx run rxdb-admin-template:migration-schema-check -- \
     rxdb-admin-template/deploy/evidence/local-preview-2026-12-12 \
     "$admin_migration_exports/first" "$admin_migration_exports/second"
   ```

4. 复验 ADMIN-US-270 AC#4。从发布对应的 Git 工作树根目录执行，传入同一次 staging 发布实际上传的三端静态根目录（包含 `index.html`）与各站点的 HTTPS origin。

   ```bash
   pnpm nx run rxdb-admin-template:hosted-secrets-check -- \
     --angular-artifact "$ANGULAR_ARTIFACT_DIR" --angular-origin "$ANGULAR_SITE_ORIGIN" \
     --react-artifact "$REACT_ARTIFACT_DIR" --react-origin "$REACT_SITE_ORIGIN" \
     --vue-artifact "$VUE_ARTIFACT_DIR" --vue-origin "$VUE_SITE_ORIGIN"
   ```

   脚本复用 `secrets-check` 规则扫描产品 Git 跟踪文件和静态产物，并匿名请求三端的 `/collaboration-api/config`。在可信发布环境中运行，脚本也会比对环境已注入的数据库连接串、口令及 service role key 的原值。`exactSecretValuesChecked` 是核对过的原值数量。成功时命中数均为 `0`，三个 `configIssue` 均为 `null`。本地预演可用回环地址复跑。

   在该 staging 项目的 Edge Functions 密钥管理页按名称核对 `ADMIN_DATABASE_URL` 等部署配置。对照第 2 节，确认静态托管的构建和运行环境均未配置服务端密钥。将脚本结果和密钥清单核对结果与该 staging 发布 ID 一起归档。

5. 用真实邮箱完成 ADMIN-US-270 AC#5。核对发件域名的 SPF 与 DKIM，收到验证码后登录。另取一码，待它自然过期后确认登录被拒，再请求新码验证可以登录。
6. 为 ADMIN-US-270 AC#6 使用 staging 的 CI 环境。将[验收脚本一览](#8-验收脚本一览)的 `ADMIN_E2E_*` 变量设为该 staging 项目的测试配置。三端站点须使用 HTTPS，函数地址由 `ADMIN_E2E_SUPABASE_URL` 派生。将同一次发布实际上传的产物按 `react/`、`angular/`、`vue/` 放到 `ADMIN_STAGING_ARTIFACTS` 下。

   ```bash
   pnpm nx run rxdb-admin-template:e2e-hosted -- \
     --release "$ADMIN_RELEASE" --artifacts "$ADMIN_STAGING_ARTIFACTS" \
     --out "$RUNNER_TEMP/admin-hosted-e2e.json"
   ```

   脚本在运行前后核对三端在线首页、公开配置中的 Supabase 项目及健康检查中的发布 ID。证据 JSON 记录发布 ID、首页摘要和每个项目的结果。三端同一组用例和 RLS 均通过时才算通过。`@local-fixture` 标记的预演数据或专用前端用例继续在本机隔离栈运行。归档该 JSON 到这次发布的 CI 制品，再按 `benchmark-edge` 的规模复测托管函数的冷启动和 CPU 计量（AC#7）。

7. 在获准的专用 staging 项目复验 ADMIN-US-270 AC#8。运行前完成产品迁移、部署函数并启用 `pg_cron` 的运行日志。归档作业作用于数据库里的全部工作台。复验开始前，项目的工作台列表须为空，运行期间只保留本次夹具。

   在发布环境中设定 `RETENTION_STAGING_DATABASE_URL`（同项目的迁移所有者连接）、`RETENTION_STAGING_PUBLIC_KEY`、`RETENTION_STAGING_ACCESS_TOKEN`（已验证邮箱的测试账号，令牌有效期覆盖全程）及 `RETENTION_STAGING_RELEASE`（函数健康检查报告的发布 ID）。

   ```bash
   pnpm nx run rxdb-admin-template:retention-check -- --staging "$RETENTION_STAGING_PROJECT_REF"
   ```

   脚本提示「基线已记录」后，在该专用项目里由迁移所有者启用每分钟执行的验收作业。

   ```sql
   SELECT cron.schedule('admin-audit-archive', '* * * * *',
     $$SELECT admin_private.archive_audit(interval '90 days', 20000, 5000)$$);
   ```

   核对预算、归档运行记录和完整分页，归档 `deploy/local/.state/acceptance/staging/` 生成的本次夹具 JSON。完成后在该项目停用验收作业，并按第 7 节配置正式频率。脚本保留夹具供复核。

8. 接入真正的错误监控（`ADMIN_ERROR_REPORT_URL` 或日志平台），人为触发一次未处理错误核对脱敏；健康检查接入告警。
9. 在 staging 上实际演练一次「发布新版 → 回滚」，并确认备份与恢复流程。
