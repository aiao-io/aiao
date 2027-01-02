# 协作服务的部署与运维手册

本手册对应 [ADMIN-US-217](../requirements/stories/collaboration/ADMIN-US-217-production-deployment-operations.md)：迁移、协作命令入口（Supabase Edge Function）与三端静态产物的发布、回滚、监控、审计归档与密钥管理。

目前的全部证据来自**本机 Docker 上的本地预演栈**（`deploy/local/`，一套完整的自托管 Supabase，按生产步骤部署）。按 [D-12](../requirements/decisions.md#d-12验收环境用本地自托管-supabase)，这些结果就是 ADMIN-US-217 等故事的验收证据。上线复验按 [D-39](../requirements/decisions.md#d-39上线复验改为在本地预演栈上验证admin-us-270) 也在预演栈上完成，由 [ADMIN-US-270](../requirements/stories/collaboration/ADMIN-US-270-hosted-supabase-reverification.md) 承载（CI 的部署验收工作流，见第 8 节）；只有托管环境才有的事项留在文末「上线前在真实环境要做的事」，第一次部署到托管 Supabase 时按它逐项做。命令入口本身的行为（命令契约、身份、权限、Realtime）见[协作包 README](../../packages/rx-collaboration/README.md)。

## 最小部署面（ADMIN-US-267）

本机工作台库下线之后，三端应用没有可以脱离协作后端运行的页面：登录与全部数据都在共享工作台里。模板的最小部署面因此是**安装集加命令入口**——Supabase（Auth、PostgREST、Realtime）上按安装清单先装平台的日志 SQL（仓库根 `docker/sql` 的 01、02、04 与生产权限脚本），再装平台的 `rx_team` SQL（`@aiao/rx-plugin-team` 的 01～07，ADMIN-US-290 阶段 A），最后装产品迁移（协作包的 `packages/rx-collaboration/supabase/migrations/`，再是商城的 `rx-admin-template/packages/shop-server/shop/migrations/`），装完安装集核对通过（ADMIN-US-281，见下文「安装清单、升级顺序与安装集核对」）；部署协作命令入口（Edge Function），再发布三端静态产物；只发静态产物而不部署这两项时登录不进去。命令入口只有一个函数、一个地址：`/collaboration-api/teams/…` 之下是平台的命令入口（推送、变更请求、审核、合并与主干保护），其余是 Admin 的接口（Admin 专属命令、公开配置与健康检查），由函数按路径分发（ADMIN-US-290 阶段 E2），不另外部署平台的命令入口，静态站点的改写规则与环境变量也不变。用户端另要一个函数：商城服务（`admin-shop`，地址 `/shop-api/…`，ADMIN-US-293），访客由它读公开目录；不部署它，管理端照常，访客读不到商品。一个 Admin 部署只有这一种安装集，不再有「只装产品迁移」的部署形态。

## 1. 本地预演栈

```bash
pnpm nx run rx-admin-template:local-up                 # 起栈；第一次运行生成 deploy/local/.env.local（随机密钥）
pnpm nx run rx-admin-template:deploy-local             # 按生产顺序发布一次（会先执行 local-up）
pnpm nx run rx-admin-template:local-status             # 容器状态与 current / staged / 函数指向的发布
pnpm nx run rx-admin-template:local-down               # 停栈，保留数据卷与 .state/
pnpm nx run rx-admin-template:local-down -- --volumes  # 连数据卷与 .state/ 一起删（.env.local 保留）
pnpm nx run rx-admin-template:local-up -- --studio     # 另起 Studio（4503）
```

`deploy-local` 依赖 `local-up`，所以停栈之后一条 `pnpm nx run rx-admin-template:deploy-local` 就能把栈拉起并发布；`local-down -- --volumes` 之后再执行同一条命令即从零重建。栈已在运行时，`local-up` 会让改过的配置生效，不用先停栈：`deploy/local/nginx.conf` 变了（自己改的，或拉到了新的一版）重建静态站点的容器，Kong 的配置变了重启 Kong。看 Nx 目标的完整输出加 `--output-style=stream`。

本地开发（`pnpm nx dev rx-admin-template`，见[产品 README](../README.md#本地整套开发环境)）复用同一套栈：以 `local-up -- --studio` 起栈，再执行迁移、设专用角色口令、按同一稳定键初始化发布预演的工作台（一个部署只有这一个工作台，D-25）并预置测试账号，三端开发服务器（4206～4208）直连网关，命令经本机 Node 协作服务（8088）。网关 CORS 因此另外放行这三个开发来源。做 AC#1 等需要干净栈的验收前，先 `local-down -- --volumes`。

compose 项目名 `admin-template-local`：容器、网络与卷都带这个前缀，不与 CI 隔离栈（`rx-supabase-*`）或其他产品的栈共用任何资源。端口只发布到 `127.0.0.1`，本预演独占 4500～4529：

| 端口       | 服务                     | 生产对应                                                                               |
| ---------- | ------------------------ | -------------------------------------------------------------------------------------- |
| 4500       | Kong 网关                | `https://<ref>.supabase.co`（`/auth/v1`、`/rest/v1`、`/realtime/v1`、`/functions/v1`） |
| 4501       | PostgreSQL 直连          | 项目数据库的直连（5432），只给迁移所有者：迁移、设口令、初始化、归档与验收脚本         |
| 4502       | 本地收件服务（inbucket） | 真实的 SMTP 服务（staging 用真实邮箱）                                                 |
| 4503       | Studio（可选）           | Supabase 控制台                                                                        |
| 4504       | PgBouncer（transaction） | Supavisor transaction 模式（6543）                                                     |
| 4505       | 错误收集器               | 真正的监控服务（见第 6 节）                                                            |
| 4510～4512 | 三端当前版本             | React / Angular / Vue 的静态站点；各自的 `/shop/` 下是用户端（同源子路径）             |
| 4513～4515 | 三端发布预览（staged）   | 静态托管的预览部署（切换前的健康检查对它做），`/shop/` 下是用户端的预览                |
| 4520       | e2e 夹具服务             | 只在对部署地址跑 e2e 时由 Playwright 起                                                |

服务：`db`（supabase/postgres 17.6.1.136）、`auth`（GoTrue v2.189.0，SMTP 发往 `mail`）、`rest`（PostgREST v14.12，`max-rows` 1000）、`realtime`（v2.102.3）、`pooler`（PgBouncer 1.26.1，固定镜像摘要，与契约测试相同）、`functions`（supabase/edge-runtime v1.74.0，主服务按线上限额：每个请求 CPU 软限 1 秒、硬限 2 秒，内存 256 MB）、`collector`（同一个 edge-runtime 镜像跑的错误收集器）、`kong`（3.9.3）、`web`（nginx 1.28，三端静态站点与它们 `/shop/` 下的用户端）、`mail`（inbucket 3.0.3），可选 `studio` 与 `meta`。

身份用**非对称 JWT 签名密钥**（生产计划用它）：GoTrue 以 ES256 私钥签用户令牌，JWKS 公开在 `/auth/v1/.well-known/jwks.json`（网关上不要求 apikey，与托管一致）；PostgREST、Realtime 与命令入口都按 JWKS 验签，签发者 `http://127.0.0.1:4500/auth/v1`。anon / service role 两个 API key 是旧式的 HS256 长期令牌（同托管的旧版 API key），GoTrue 的 `JWT_KEYS` 另带一把只验签的对称密钥，PostgREST 与 Realtime 的 JWKS 也带它，JWKS 接口不公开这把对称密钥。access token 有效期 15 分钟。

### 状态目录 `deploy/local/.state/`（不进仓库）

| 路径                              | 内容                                                                                                                                                    |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `site/releases/<发布 ID>/`        | 一次发布的全部产物：`web/{react,angular,vue,storefront}`、`functions/{admin-collaboration,admin-shop}`（两个函数的入口与 esbuild 产物）、`release.json` |
| `site/current`、`site/staged`     | 指向某个发布目录的相对符号链接：当前版本、正在发布的预览                                                                                                |
| `site/functions`                  | 指向在线函数的链接（`releases/<发布 ID>/functions`），函数容器挂载它                                                                                    |
| `edge-runtime/main/`              | 函数容器的主服务，`local-up` 从协作包复制                                                                                                               |
| `private/`（700）                 | 由 `.env.local` 生成的 Kong 声明式配置（含 API key）与 PgBouncer 口令文件                                                                               |
| `monitor/errors.jsonl`            | 错误收集器收到的报告（已脱敏）                                                                                                                          |
| `deployments.jsonl`               | 发布记录：每次发布、失败与回滚一行                                                                                                                      |
| `acceptance.jsonl`、`acceptance/` | 对部署地址跑的 e2e 结果（与发布 ID 关联）与各验收脚本的结果                                                                                             |
| `stack.json`                      | 栈的非密钥信息：初始管理员账号与 ID                                                                                                                     |

## 2. 环境变量与密钥

服务端密钥**只来自部署环境**。本地预演里它就是 `deploy/local/.env.local`：`local-up` 第一次运行时用随机数生成，权限 600，被 `deploy/local/.gitignore` 忽略，已存在时绝不覆盖；仓库里只有不含任何值的 [`.env.example`](local/.env.example)。前端产物不含任何服务端密钥：三端在运行时经 `GET /collaboration-api/config` 取公开地址与 anon key。

| 变量                                                           | 用途                                                                     | 本地预演                          | 生产（托管 Supabase）                                                           |
| -------------------------------------------------------------- | ------------------------------------------------------------------------ | --------------------------------- | ------------------------------------------------------------------------------- |
| `POSTGRES_PASSWORD`                                            | 数据库超级用户与 Supabase 内置角色的口令；迁移所有者连接 `postgres` 用它 | `.env.local`                      | 项目数据库口令（控制台），只在可信的部署环境里                                  |
| `JWT_SECRET`                                                   | 旧式 HS256 共享密钥：签 anon / service role API key                      | `.env.local`                      | 托管项目的 JWT secret（迁到新 API key 后停用）                                  |
| `ANON_KEY`                                                     | 公开 anon key：浏览器与命令入口的公开配置                                | `.env.local`                      | 控制台的 anon / publishable key                                                 |
| `SERVICE_ROLE_KEY`                                             | service role key：预演栈在 Auth 里建初始管理员、e2e 夹具；初始化不用它   | `.env.local`                      | 控制台的 service role / secret key，只给部署与测试环境                          |
| `JWT_KEYS` / `JWT_JWKS`                                        | GoTrue 的 ES256 签名私钥；PostgREST 与 Realtime 校验用的公开 JWKS        | `.env.local`                      | 控制台启用非对称签名密钥即可，平台自管                                          |
| `REALTIME_DB_ENC_KEY`、`SECRET_KEY_BASE`、`PG_META_CRYPTO_KEY` | Realtime 与 Studio 的内部密钥                                            | `.env.local`                      | 平台自管                                                                        |
| `ADMIN_SERVICE_PASSWORD`                                       | 协作专用角色 `admin_collaboration` 的口令（流水线第 2 步设置）           | `.env.local`                      | 部署环境的密钥，同时出现在函数密钥 `ADMIN_DATABASE_URL` 里                      |
| `ADMIN_BOOTSTRAP_KEY`                                          | 初始化的稳定键（初始化幂等）                                             | `.env.local`                      | 部署环境的密钥                                                                  |
| `ADMIN_OWNER_DATABASE_URL`                                     | 迁移所有者的连接：迁移、口令、初始化、归档                               | 由 `POSTGRES_PASSWORD` 拼出       | 直连或 session 模式的连接串，只在部署环境                                       |
| `ADMIN_INSTALL_APPLICATION`                                    | 商城的应用目录，不是密钥：安装与核对时给出                               | `deploy-local` 自己设             | 流水线里设成检出目录下 `rx-admin-template/packages/shop-server/shop` 的绝对路径 |
| `ADMIN_DATABASE_URL`                                           | 命令入口以专用角色连库                                                   | `pooler:6432`（compose 内）       | `supabase secrets set`：`admin_collaboration.<ref>@<Supavisor>:6543`            |
| `ADMIN_JWKS_URL` / `ADMIN_JWT_ISSUER`                          | 命令入口本地验签                                                         | `http://kong:8000/...` / 网关地址 | `https://<ref>.supabase.co/auth/v1/.well-known/jwks.json` / `…/auth/v1`         |
| `ADMIN_ALLOWED_ORIGINS`                                        | 允许的工作台与用户端来源                                                 | 4510～4515                        | 三端的正式域名                                                                  |
| `ADMIN_ERROR_REPORT_URL`                                       | 错误收集器地址（可选，见第 6 节）                                        | `http://collector:9000/ingest`    | 监控服务的 HTTP 接入地址（可能带它自己的密钥，按密钥对待）                      |
| `ADMIN_RELEASE`                                                | 发布标识：出现在健康检查与错误报告里，不是密钥                           | 流水线重建函数容器时传入          | `supabase secrets set ADMIN_RELEASE=<发布 ID>`（随函数部署更新）                |

托管平台会给函数注入 `SUPABASE_SERVICE_ROLE_KEY` 与 `SUPABASE_DB_URL`；本地预演照样注入，命令入口从不读取它们（`runtime.spec.ts` 以环境访问记录证明）。

函数密钥是整个项目共用的，商城服务的函数也拿得到上表的各项，但只读 `SUPABASE_URL`、`SUPABASE_ANON_KEY`（托管平台自动注入）、`ADMIN_ALLOWED_ORIGINS`、`ADMIN_ERROR_REPORT_URL` 与 `ADMIN_RELEASE`，不连数据库，交给它的 key 不是公开 key 就不启动。不用函数、自己跑 Node 进程时（`node packages/shop-server/dist/main.js`），给它这几个变量，监听地址与端口是 `ADMIN_SHOP_HOST`（默认全部地址）与 `ADMIN_SHOP_PORT`（默认 8089），反向代理去掉 `/shop-api` 再转给它。

核对命令：`pnpm nx run rx-admin-template:env-check`——扫描当前发布的三端与用户端产物（`check-secrets` 的产物规则，再逐字节搜 `.env.local` 里每个密钥的原值），以及函数产物、第 1 步装进数据库的`rx_team` SQL 与产品迁移、产品根里不被 git 忽略的全部文件（这几处按值规则扫，也搜原值）；逐个容器读环境变量，确认密钥只在需要它的服务端容器里（以 `local-up -- --studio` 起栈时 meta、studio 容器同样核对，没带时它们不存在、跳过）、函数的连接串与密钥都来自部署环境、静态站点容器没有任何密钥；三端下发的公开配置只有地址与 anon key；`.env.local` 权限 600、被忽略且未被跟踪。仓库门禁仍是 `pnpm nx run rx-admin-template:secrets-check`。

## 3. 发布

```bash
pnpm nx run rx-admin-template:deploy-local --output-style=stream
```

[`scripts/deploy-local.mjs`](scripts/deploy-local.mjs) 按生产顺序执行 8 步。`rx-admin-collaboration` 是协作包自带的命令，`deploy-local` 直接用 Node 运行它。下文手工执行的写法是在仓库根跑 `pnpm -C rx-admin-template exec rx-admin-collaboration --install`，换参数就是别的步骤。

协作包现在还和模板在同一个仓库里，命令与函数要先构建才有：模板的 Nx 目标会先做；手工执行或接进生产流水线时，自己先跑 `pnpm nx run-many -t build build-edge -p rx-collaboration`，改了它的源码要重跑。商城服务（`packages/shop-server/`，ADMIN-US-293）同样先构建才有函数：`pnpm nx run rx-admin-template-shop-server:build`。跑过一次 `deploy-local` 就都构建过了。

**安装与核对每次都要给出商城的目录。** 协作包的安装只装它自己；商品目录、订单与购物车的迁移、安装基线与回滚说明在商城的应用目录 [`rx-admin-template/packages/shop-server/shop/`](../packages/shop-server/shop/) 里，由 `ADMIN_INSTALL_APPLICATION`（绝对路径）交给安装与核对（[协作包 README](../../packages/rx-collaboration/README.md#带上应用自己的迁移)）。`deploy-local`、本地开发、全栈用例与 `migration-check` 都已经带上；生产流水线与手工执行要自己设，下文凡是 `--install` 与 `--verify-install` 都要：

```bash
export ADMIN_INSTALL_APPLICATION="$PWD/rx-admin-template/packages/shop-server/shop"   # 在仓库根
pnpm -C rx-admin-template exec rx-admin-collaboration --install
```

漏给时，装过商城的库在判定起点那一步就停下，库里没有变化；空库会照常装完，只是没有商城，带上目录再装一次就补齐。

8 步分别是：

| #   | 步骤                 | 本地预演                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | 生产                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| --- | -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | 安装                 | `rx-admin-collaboration --install`，`ADMIN_INSTALL_APPLICATION` 是商城的目录（迁移所有者连接：判定起点，平台 SQL 同一个事务，`rx_team` SQL 01～07 逐个文件，再按名执行协作包的迁移与商城的迁移，最后安装集核对；核对不通过即停）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | 同一命令、同一个变量（不用 `supabase db push`：它只推产品迁移，绕过安装清单）                                                                                                                                                                                                                                                                                                                                                                        |
| 2   | 专用角色口令         | `rx-admin-collaboration --service-password`（`ADMIN_SERVICE_PASSWORD`，只发 SCRAM 校验值）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | 同一命令                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 3   | 部署函数             | 两个函数拷进发布目录，不在这里构建：协作包里打好的（`supabase/functions/admin-collaboration/`）与商城服务打好的（`packages/shop-server/supabase/functions/admin-shop/`）；函数链接指向它们，以发布 ID 重建函数容器，等健康检查报出该 ID                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | `supabase secrets set --project-ref <ref> ADMIN_RELEASE=<ID>`、`supabase functions deploy admin-collaboration --no-verify-jwt --project-ref <ref> --workdir rx-admin-template/node_modules/@aiao/rx-collaboration`、`supabase functions deploy admin-shop --no-verify-jwt --project-ref <ref> --workdir rx-admin-template/packages/shop-server`：部署的是同一份打好的函数。线上有旧版用户端时 `admin-collaboration` 留到最后，次序见第 10 节第 10 条 |
| 4   | 初始化（幂等）       | `rx-admin-collaboration`，不带参数（稳定键一致时返回既有工作台）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | 同一命令                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 5   | 构建三端与用户端产物 | 三个管理端应用的 `build`；用户端按子路径构建：`nx run rx-admin-template-storefront:build:production --baseHref=/shop/`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | 同一命令（用户端单独一个源时不加 `--baseHref`，见第 10 节）                                                                                                                                                                                                                                                                                                                                                                                          |
| 6   | 发布 release 目录    | 三端产物与用户端产物拷进 `releases/<发布 ID>/web/`（用户端在 `web/storefront/`），写 `release.json`（源码的 `git.commit`、迁移清单与各产物摘要），`staged` 指向它                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | 上传到静态托管的新部署（不切流量）                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 7   | 健康检查             | 函数 `/health`（数据库与 Auth、发布 ID）、Auth / REST / Realtime、三端预览：首页、前端路由、脚本、`/collaboration-api/config` 与 `/collaboration-api/health` 改写；三端预览 `/shop/` 下的用户端：首页是本次发布的、base href 是 `/shop/`、子路径下没有对应文件的地址回用户端的首页、脚本与 `storefront-sw.js` 按 JavaScript 下发、同源的 `/collaboration-api/config`、同源的 `/shop-api/catalog/manifest` 有远端身份与版本并带共享缓存的响应头；三端预览的产物（经 `staged` 链接的 `web/<端>`，站点根下用户端自己的 `/shop/` 目录除外）里的脚本、页面、样式与 JSON 不含用户端独有的标记（下单与购物车的 RPC 名与表名、`storefront-sw.js`、离线外壳的缓存前缀、本机存储的前缀与库名，见 `lib/stack.mjs` 的 `storefrontMarkers`），有一处即失败并写明文件与标记（ADMIN-US-283 AC#11） | 对预览部署做同样的检查                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 8   | 原子切换 current     | 临时链接 rename 覆盖 `current`（POSIX 原子），再核对三端送出的就是本次发布的页面，三端 `/shop/` 下的用户端再按第 7 步的用户端核对做一遍，经 `current` 链接的三端产物再按第 7 步的标记扫一遍，确认线上的管理端产物里没有用户端的代码                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | 静态托管的「发布 / promote」                                                                                                                                                                                                                                                                                                                                                                                                                         |

**任一步失败即停止**：后面的步骤不执行；第 3 步已上线的新函数换回上一份产物（重建函数容器，等健康检查报出上一个发布 ID），第 6 步建的 `staged` 链接撤掉，线上仍是上一个发布。第 8 步切换之前失败时 `current` 从未改动；切换开始之后失败（rename、核对三端与用户端、撤 `staged`）时，这一步在切换前登记的补偿把 `current` 换回切换前的发布（先于上面两条补偿执行），`current` 与函数因此一起回到上一个发布，不会停在「新网页 + 旧函数」。迁移只向前、不回退（第 5 节）。

- **发布 ID**：`r<UTC 日期>-<时刻>-<提交前 7 位>`，例如 `r20261118-062816-121bbf2`；本地有未纳入 git 历史的改动时清单里 `git.dirty` 为 true。托管平台上，健康检查报出的 ID 取自全项目共用的密钥 `ADMIN_RELEASE`，[改了立刻生效，不用重新部署](https://supabase.com/docs/guides/functions/secrets)：还没换的旧函数也会报新的 ID，单凭它不能认定协作函数已经换版。`admin-collaboration` 留到最后部署时，按第 10 节第 10 条的办法确认。
- **发布记录** `.state/deployments.jsonl`：发布 ID、开始与结束时间、每一步的状态与耗时、失败的步骤与原因（是否注入）、补偿动作及结果、发布前后的 current 与函数、失败时线上是否回到发布前的状态（`restored`，补偿没做完时为 false，终端报错也会如实写明）、健康检查结果，不含任何密钥。
- **历史发布**：保留最近 5 个上线过的发布，当前、上一个在线与函数正在用的发布从不删除；失败的发布目录在下一次成功发布时删除。
- **失败注入**：`ADMIN_DEPLOY_FAIL_STEP=<N>` 让第 N 步在它的注入点失败（第 1～7 步在这一步的工作做完之后，第 8 步在 rename 之前）；第 8 步另有 rename 之后、核对三端之前的注入点：`ADMIN_DEPLOY_FAIL_STEP=8 ADMIN_DEPLOY_FAIL_POINT=switched`。`pnpm nx run rx-admin-template:failure-drill` 依次注入 1～8 步与 `8:switched`（`-- --steps 3,8:switched` 可指定），每次断言：非 0 退出、记录里是这一步、后面的步骤都跳过、补偿成功、`current` 不变、`staged` 已撤、函数健康检查报出旧发布、三端仍送出旧发布的页面；`8:switched` 另断言第 8 步登记的补偿把 `current` 换回了旧发布。
- 静态站点把 `/collaboration-api/*` 改写到函数（nginx：`/functions/v1/admin-collaboration/$1`，与 Netlify 的 `/collaboration-api/* <函数地址>/:splat 200` 相同），请求体上限放宽到 5 MiB（命令上限 4 MiB；Netlify 等托管的代理有自己的上限，要确认）。`/shop-api/*` 同样改写到商城服务的函数（nginx：`/functions/v1/admin-shop/$1`，Netlify 另加一条 `/shop-api/* <商城函数地址>/:splat 200`），只有不带请求体的读接口，共享缓存的响应头要原样带回。
- 用户端挂在三端每个站点的 `/shop/` 下（与管理端同源）：nginx 把 `/shop/` 内部改写到同一状态（`current` / `staged`）的 `web/storefront`，子路径下没有对应文件的地址回用户端的首页，不落到管理端的回退；`/shop` 重定向到 `/shop/`。当前版本是 `http://127.0.0.1:4510/shop/`（4511、4512 同），预览是 4513～4515 的 `/shop/`。它的公开配置走同一个源的 `/collaboration-api/config`，公开目录走 `/shop-api/catalog`，都是上一条的改写。

## 4. 回滚

```bash
pnpm nx run rx-admin-template:rollback-local                       # 回到当前发布之前最近一次上线的发布
pnpm nx run rx-admin-template:rollback-local -- --to <发布 ID>    # 回到指定发布
```

[`scripts/rollback-local.mjs`](scripts/rollback-local.mjs)：

1. 定目标（发布记录里当前之前最近一次上线的发布，或 `--to`），目标的发布目录与清单必须还在；
2. **函数回到目标发布的产物**：函数链接指向它，以它的发布 ID 重建函数容器，等健康检查报出目标 ID（生产：把目标发布里保存的 `functions/` 下的每个函数放回一个目录的 `supabase/functions/` 下，以它为 `--workdir` 逐个重新部署：`supabase functions deploy <函数名> --no-verify-jwt --project-ref <ref> --workdir <目录>`；回到还没有商城服务的发布时没有 `admin-shop`，那时的用户端读协作函数上的目录，并 `supabase secrets set --project-ref <ref> ADMIN_RELEASE=<目标 ID>`）；
3. **三端切回**：`current` 原子地指向目标发布，核对三端送出目标发布的页面（生产：静态托管回滚到上一个部署）；
4. **迁移不回退**：列出当前发布有、目标发布没有的迁移，以及它们的回滚与前向修复说明（协作包的 [`supabase/migrations.json`](../../packages/rx-collaboration/supabase/migrations.json) 与商城的 [`shop/migrations.json`](../packages/shop-server/shop/migrations.json)）；
5. 健康检查通过后写发布记录（`result: rolled_back`）。

工作台的数据（主干、分支、变更请求与审计）都在数据库里，回滚应用不动它们。前提是每个迁移对上一版代码兼容（只增不删、不改语义）；做不到的迁移必须拆成「先加、再切代码、最后删」几次发布。

**跨过 ADMIN-US-290 的阶段边界不能只回滚应用。** 下面四个阶段各改了上一版代码依赖的库对象，不满足「对上一版代码兼容」；要回到其中某个阶段之前的发布，只能从空库重建（预演栈先 `local-down -- --volumes`，再部署目标发布）。产品没有存量部署，不提供数据搬迁（[D-31](../requirements/decisions.md#d-31首发无需旧版本升级)、[D-42](../requirements/decisions.md#d-42协作服务端迁到平台的做法) 第 4 项）：

- 阶段 M：成员与邀请改存平台的 `rx_team.members` / `rx_team.invitations`，由浏览器直接调平台的 RPC；
- 阶段 C：主干记录、版本、引用、变更请求、合并预览、审核与工作台的规则和数据模式改存 `rx_team`；
- 阶段 E1：失效通知改发平台的私有频道，广播函数 `admin_private.broadcast()` 的签名变了，之前的服务端每条改状态的命令都会报内部错误；
- 阶段 E2：版本下载改读平台的 `rx_team_commit_page()`，之前的客户端要用的下发函数与两个兼容视图不再建；命令改发平台的路由，之前的函数没有这些路由。

同一阶段之后的两个发布之间照上面的五步回滚。

**平台的日志 SQL 也不随应用回退**：旧版的页面接着用这一版的脚本。平台 SQL 自己出了问题、要先退回旧版顶一阵时，在**一个事务**里依次执行：

1. `SET LOCAL statement_timeout = 0;`，旧版的 `02-rx-sync-functions.sql` 与 `04-rx-utils-functions.sql`；
2. 产品的三个覆盖 `rx_caller_grants()`、`rx_caller_buckets()`、`rx_caller_can_edit()`，照退回之前的定义重建（事先用 `pg_get_functiondef()` 记下）；
3. 这一版的 `production/rx-change-log-downgrade.sql`，不要漏：旧版靠它留下的记号认出升级之后推过的改动，没有它，设备没等到答复再推一次就会写第二遍；
4. 旧版的 `production/rx-change-grants.sql`，再执行 `REVOKE ALL ON FUNCTION public.rx_caller_grants() FROM PUBLIC, anon;`（权限脚本把它授给了访客）。

碰上正在推送、下单的，可能报 `deadlock detected` 或 `lock timeout`：整个事务回滚，什么都没改，再执行一遍就好。

业务表不动，日志一条不删，产品迁移留在这一版。退回期间不要跑安装步骤，也不要发布（流水线第 1 步就是它）：它会把平台 SQL 又升上来。以后要再升级，照常跑一次安装，日志照那时的样子重新做一遍（要人看过的内容也再列一遍），第 3 步漏跑了的也一样；上一次换下来的旧日志改名为 `rx_change_before_rebuild_<时间>` 留着，客户端读不到，安装集核对只提示一句（`note:` 开头），不算偏差，不再需要就删。

函数与三端前端必须一起回滚（上面第 2、3 步）：平台的命令由前端翻成平台请求、把平台的拒绝换成 Admin 的报错，Admin 专属命令的报错以中文原文经 HTTP 交给前端，再由前端的词条目录翻译成界面语言（ADMIN-US-228）。只回滚一方，请求的形状与报错文案都可能对不上。

**演练**：`pnpm nx run rx-admin-template:rollback-drill` 在发布 A 上合并一条记录，发布新版 B 并在 B 上再合并一条，回滚到 A，断言函数与三端都回到 A、主干头 / 修订号 / 审计总数 / 主干记录与回滚前完全相同，在 A 上再合并第三条照常成功（推送、变更请求与合并都经平台的路由，所以 A 也要是阶段 E2 起的发布），最后对三端各跑一遍浏览器冒烟（`e2e/deployed-smoke.spec.ts`：登录、打开演练工作台，三条记录都在主干里）。

### 各迁移的回滚说明

完整内容（含 SQL）写在两份文件里：`rx_team` SQL 与协作包迁移的在 [`supabase/migrations.json`](../../packages/rx-collaboration/supabase/migrations.json)，商城迁移的在 [`shop/migrations.json`](../packages/shop-server/shop/migrations.json)。新增迁移必须在自己那一份里登记，`deploy-test` 核对每个迁移文件都有完整的说明。各条能不能撤销、对数据的影响与前向修复都以它们为准，这里不另抄一份表。只看 `reversible` 不够，动手之前先读那一条的 `rollback`（语句、前提与先后）与 `dataImpact`：标 `true` 的撤销时也可能丢数据，例如 `202612020245_notification_kinds.sql` 的回滚删掉没有变更请求的通知，以及通知的 `kind`、`details` 两列；标 `false` 的有几条在同一阶段之内仍可以撤销，例如 `202612130282_public_catalog.sql`，语句同样写在 `rollback` 里。`rollback` 写明不回滚又没有给出撤销语句的（`rx_team` SQL 都是），出错时按 `forwardFix` 前向修复。

**回滚登记了日志的表**（`202612130282`、`202612130284`、`202612130285`、`202612130286`）：删表的同时要删掉它在 `public.rx_sync_entity` 里的登记，以及它在 `public.rx_change` 与 `public.rx_change_history` 里的行，`shop/migrations.json` 里这几条的回滚语句已经包含这两步。订单、购物车连同变更历史因此找不回来，要留的先备份。只删表不删登记时，下一次部署重建的表没有日志触发器，登记的辅助步骤 `ensure_sync_registration()` 报偏差，提示的 `repair_sync_registration()` 也救不回来（表只存在于失败的迁移事务里），安装步骤一直停在第 1 步。删掉登记之后重新部署按「没登记过」重新登记；已经拉取过的副本留着旧行，直到这些行再有变化。只留下日志与历史里的行时，重新部署不受影响，但以后不带商城的目录安装，核对会把它们报成 `seed rows`，安装以非零退出，订单的内容也还读得到。升级时换下来的旧日志（`rx_change_before_rebuild`）不用管：商城的表都有分区，它们的日志不搬进那里。几条之间有依赖，按倒序回滚：先 `202612130286`，再 `202612130285`、`202612130284`、`202612130282`，`202612130281` 最后（通常不回滚）。以后都不要商城了，撤完紧接着不带 `ADMIN_INSTALL_APPLICATION` 安装一次。商城服务的集成用例 `shop-install.integration.spec.ts` 在有商品、订单与购物车的库上照这些语句倒序回滚，不带目录、再带上目录各装一遍，核对都通过；`install-upgrade.integration.spec.ts` 从 v0.0.31 装的库升级上来，同样照做一遍。

## 5. 迁移

### 数据模式升级（ADMIN-US-246 步骤三）

数据模式只由部署登记：Admin 命令入口上的 `schema` 命令与平台的登记路由都拒绝成员的会话（含管理员）。发布流水线第 4 步在初始化之后先演练、再登记，执行者是部署身份 `deploy:<发布 ID>`：

- `pnpm -C rx-admin-template exec rx-admin-collaboration --schema-dry-run`：按新清单核对主干的全部记录，整笔回滚、什么都不写；报告写明会升级（`upgradable`）、已是最新（`current`）或不能升级（`rejected`，带前 100 条违规与总数）。不能升级或编号相同而内容不同时退出非零，流水线停在这一步，第 3 步已上线的函数换回上一份产物，current 不动，工作台的数据模式不变。
- `pnpm -C rx-admin-template exec rx-admin-collaboration --schema-register`：同一事务里升到新编号、重建键索引并留一条审计；同一发布重跑时已是最新，不再写审计。
- 环境变量：`ADMIN_OWNER_DATABASE_URL`、`ADMIN_SCHEMA_FILE`、`ADMIN_TEAM_ID`、`ADMIN_APP_ID`、`ADMIN_RELEASE_ID`。
- 回滚：数据模式只追加，登记之后不回退编号；回滚应用版本时旧版本应用看到工作台编号比内置的高，按「应用有更新、刷新页面后可用」只读（ADMIN-US-246 AC#6、AC#7），由部署方发布兼容新编号的版本恢复写入。

### 安装清单、升级顺序与安装集核对（ADMIN-US-281）

一个 Admin 部署按固定顺序安装：平台的日志 SQL 在前，平台的 `rx_team` SQL 居中，产品迁移在后；产品迁移先是协作包的，再是商城的。平台 SQL 直接读仓库根 `docker/sql` 里的同一份文件，不复制；**不装**平台的测试夹具（03）、两个 demo 的 SQL，也不用平台的整套初始化脚本（它会装这两样）。

`rx_team` SQL（ADMIN-US-290 阶段 A，D-42）直接读 `@aiao/rx-plugin-team` 随包发布的参考 SQL（`packages/rx-plugin-team/sql/` 的 01～07，协作包依赖这个包），同样不复制：每个文件自带事务，**逐个文件**执行、各自生效，平台的日志 SQL 的事务结束之后、产品迁移之前装。**不装**平台默认的授权函数 `08-default-grants.sql`：`rx_caller_grants()` 由 Admin 独占，同时给出 `team:<…>`（平台的读取函数与 `rx:team:` 私有频道认它）与 `team:<…>:app:<…>`（订单、购物车与日志分区认它）。`rx_team` SQL 不创建、不替换授权函数，重跑它不会出现拒绝窗口。成员与邀请（ADMIN-US-290 阶段 M）只存在平台的 `rx_team.members` / `rx_team.invitations`：`rx_team` SQL 03、04 把六个成员与邀请命令（`rx_team_invite`、`rx_team_invitation_revoke`、`rx_team_invitation_accept`、`rx_team_invitation_decline`、`rx_team_set_permissions`、`rx_team_leave`）授给 `authenticated`，浏览器直接调用，规则在平台的事务里裁决，迁移 `202611290001_team_grants.sql` 再明确授一次。Admin 的规则分两处：初始化在建工作台的同一个事务里经 `rx_team.ensure_team()` 建 `rx_team.teams` 的行、经 `rx_team.set_member_rules()` 写下成员规则（最后一名管理员要持六项权限，邀请只能授予五个角色预设）；迁移 `202612190290_team_member_events.sql` 在平台成员表与邀请表上挂五个触发器——邀请权限按词表顺序去重、邀请人失权之后不能拒绝、邮箱未验证的成员不能退出三条 BEFORE 规则，以及在 RPC 自己的事务里写 Admin 审计（邮箱打码的快照）、「邀请被拒」「角色变更」「成员离开」通知、修订号与失效通知的两个 AFTER 触发器（阶段 E1 起失效通知经 `admin_private.broadcast()` 发到平台的私有频道 `rx:team:<团队>`，撤权事件只由平台成员表上的触发器发）。`admin_private.memberships` 变成按 `team_id` 的兼容视图（平台成员表连工作台表：同一个 `team_id` 的成员是它下面每个工作台的成员），成员的分支用量另存 `admin_private.member_usage`，`admin_private.invitations` 没有了；删掉一个 `team_id` 的最后一个工作台时 `team_cleanup()` 随之删掉它在平台表里的邀请、成员与 `rx_team.teams` 的行。授权函数的 `team:<…>` 与 `team:<…>:app:<…>` 都由 `rx_team.members` 派生。安装步骤在每个 `rx_team` SQL 文件自己的事务里、事务结束之前核对客户端（访客与登录账号）能执行的 `public.rx_team_*` 函数恰好是允许名单（六个命令与成员列表、邀请列表、邀请预览、版本分页 `rx_team_commit_page()` 四个读取函数，都只给登录账号；`install-check.ts` 的 `clientTeamFunctions`）：平台多出一个客户端能调的 `rx_team_*` 函数、给访客授了执行权或改了签名，那个文件回滚、安装失败，错误里列出每个函数实际与应有的执行者；最后一个文件之后另要求名单里的都在。同一处另核对访客与登录账号碰不到 `rx_team` 模式与它的表（模式的 USAGE、表、视图与序列上的任何权限，含列权限），守着成员命令的触发器没有被删掉或停用（平台 04 建的邀请组合触发器 `invitations_permission_sets` 从 04 起要在，Admin 的「邀请只能授予五个角色预设」只由它执行；Admin 的五个触发器在这个文件执行之前就在、生效的，`COMMIT` 之前仍要在），偏差同样让那个文件回滚。只看在不在、调用的函数与是否生效还不够：`CREATE OR REPLACE TRIGGER … WHEN (false)` 或把触发器函数换成直接 `RETURN NEW`，名字与函数都不变。同一处另按安装基线的 `memberGuards` 一节核对这六个触发器的定义（`pg_get_triggerdef()` 的输出：时机、事件、`UPDATE OF` 的列与 `WHEN` 条件；核对之前先 `SET LOCAL search_path TO DEFAULT`，文件在事务里改的 `search_path` 不影响写法）与它们调用的函数的定义摘要（`pg_get_functiondef()` 的 md5：函数体、`SET` 的配置、定义者权限、易变性），平台的从 04 起、这个文件执行之前就在且与基线一致的每个文件都要，不一致就让那个文件回滚，错误里写出实际与基线的定义或摘要；安装集核对报同样的偏差。每个文件另在它自己的 `BEGIN;` 之后读一份 `public` 里函数与表、视图、序列的快照，`COMMIT` 之前比对：这个文件新建或改动（函数体、参数、定义者权限、所有者、视图的规则、行级安全、策略或客户端的权限变了）、访客或登录账号能执行或读写的对象，名字以 `rx_team_` 开头的函数之外，必须在 `install-check.ts` 的允许名单 `clientTeamPublicObjects` 里、客户端的权限也与名单一致，现在只有 02 的作用域函数 `rx_caller_scopes()`（访客与登录账号能执行）与 06 的只读投影 `rx_team_refs`（只给登录账号读）。Supabase 的默认权限让 `public` 里新建的函数、表与视图访客与登录账号都能用，平台多建一个定义者函数或一个读 `rx_team` 表的视图，那个文件就回滚，错误里列出对象、新建还是改动、是否定义者权限与客户端的权限。之前就在、这个文件没碰过的 Admin 对象不算；客户端碰不到的新对象不拦，安装集核对照旧报成多出来的对象。文件的第一条语句必须是 `BEGIN;`、最后一条是 `COMMIT;`，中间不能有任何事务控制（`COMMIT`、`END`、`ROLLBACK`、`ABORT`、`BEGIN`、`START TRANSACTION`、`SAVEPOINT`、`RELEASE`、`PREPARE TRANSACTION`，大小写不论、与别的语句写在同一行也算；注释、字符串与美元引用里的不算）：中途 `COMMIT` 会让之前的语句在核对之前生效；不是这个形状、或字符串、注释、美元引用没收尾无法判定时，安装在执行任何 SQL 之前报错，写明文件与行号。这些核对针对的是平台参考 SQL 的**意外漂移**（同一个仓库里改动的平台文件放宽了授权、停掉了守卫触发器或改了它的条件），不是有意绕过：`rx_team` SQL 以迁移所有者的身份执行，能改角色的会话设置（如 `session_replication_role`）、建新模式并让 PostgREST 暴露它、授列级权限，同一个事务里的核对拦不住以所有者身份写下的恶意 SQL；对 `packages/rx-plugin-team/sql/` 的改动按代码评审把关，安装集核对（`verify-install`）在安装之后再报出它看得见的偏差。每个文件开头先复位会话级的 `search_path`，上一个文件不带 `LOCAL` 的设置不会带进下一个文件的核对。阶段 M 之前装的库（`admin_private.memberships` 还是表，或还有 `admin_private.invitations`）起点判定为 `pre-team-members`，安装与只重跑产品迁移都在执行任何 SQL 之前拒绝、写明从空库重建（D-31、D-42 第 4 项）：预演栈先 `local-down -- --volumes` 再 `deploy-local`；回滚跨过阶段 M 同样要从零重建（回滚演练在阶段 F 重定基线）。部署方在同一个 `team_id` 下多初始化一个工作台，会让它的初始管理员成为这个 `team_id` 下每个工作台的成员（`ensure_team` 保留已有成员，成员按 `team_id` 算）：一个部署只初始化一个工作台（C12）。协作专用角色 `admin_collaboration`（NOINHERIT）经 `WITH INHERIT TRUE` 的成员资格加入 `rx_team` SQL 06 建的 `rx_team_commands`。工作台的 `team_id`（`ADMIN_TEAM_ID`）要符合平台的写法（字母、数字、下划线与连字符，至多 64 个字符），否则初始化建工作台时 `rx_team.teams` 的约束拒绝。已部署目标的全栈用例（`e2e-deployed`、`e2e-local`）新建的测试工作台的 `team_id` 由它派生（`packages/rx-collaboration/scripts/e2e-fixtures.mjs` 的 `teamAfterDeployed()`），同样不超过 64 个字符、按码点排在它之后：`team_id` 不超过 43 个字符时是它加 `-e2e-` 与 16 位随机十六进制，更长时只保留前缀、把前缀之后的那个字符换成码点更大的一个再接后缀。清单在协作包的 [`src/server/install.ts`](../../packages/rx-collaboration/src/server/install.ts)，发布流水线、本地开发（`nx dev`）、全栈用例的一次性栈、协作包的集成用例与基准脚本都经它安装；协作包的入口核对（`tests/install-entries.spec.ts`）不允许任何入口绕过它只装产品迁移。

`pnpm -C rx-admin-template exec rx-admin-collaboration --install`（流水线第 1 步）先**判定起点**：

| 起点                                    | 判定                                                                                                                                                                                                                                                       | 做什么                                                                                                                                                                                                                                                                                                                                                                                                        |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 空库                                    | 没有 `admin_private`，也没有任何平台对象                                                                                                                                                                                                                   | **首次安装**：系统表、日志函数、工具函数与生产权限脚本**同一个事务**，任一份失败整体回滚，库里不留任何平台对象；系统表脚本末尾的整库授权与关掉日志表行级安全的那一段，由同一事务里的生产权限脚本收回。之后全量执行产品迁移                                                                                                                                                                                    |
| 已按本安装集装好                        | 平台的系统表与日志函数、工具函数齐全，都是这一版，日志表开着行级安全与按分区的读策略，`rx_team` SQL 01～07 齐全；还没有 `admin_private` 时 `public` 里只有平台对象与 `rx_team` SQL 的对象（产品迁移失败留下的库）                                          | **升级**：平台的增量脚本（`production/rx-sync-access-upgrade.sql`）、日志函数、工具函数、重做日志（`production/rx-change-log-rebuild.sql`，做过的库里它什么都不动）与生产权限脚本同一个事务（平台的升级指引，**不重跑系统表脚本**）；装过产品迁移的库在**同一个事务**里、工具函数脚本之后按原样重建产品的三个覆盖，生产权限脚本之后放回它们的执行权（见下文）。之后逐个重跑 `rx_team` SQL，再全量重跑产品迁移 |
| 平台 SQL 是旧版（`platform-outdated`）  | 早先就有的六张系统表、日志函数与工具函数都在，但缺这一版加的表（推送回执 `rx_push_receipt`、客户端编号 `rx_push_client` 等），或函数还是旧版的，或日志还没有重做过；行级安全关着、读策略没了的（误跑过系统表脚本）也算。判定依据逐条写明旧在哪里、哪里敞着 | 同「已装好」走**升级**，缺的补齐、旧的换掉、日志重做一次、客户端的权限收回，不用从空库重建，见下文「从旧版平台升级」。只重跑产品迁移（`rerunProductMigrations`）在这个起点上拒绝；安装集核对只报这一条，都写明先跑安装                                                                                                                                                                                        |
| 有不认识的表（`unknown-application`）   | 平台对象齐全（旧版的也算），平台登记表 `rx_sync_entity` 里却有安装基线没有的实体；判定依据逐个写明。先看这一条，再看平台 SQL 是不是旧版、`rx_team` SQL 装齐没有                                                                                            | 停止并报告判定依据，库里没有任何变化。写的是 `AdminOrder`、`CartItem` 等商城的实体，就是漏给了商城的目录：设好 `ADMIN_INSTALL_APPLICATION`（见第 3 节）再装，旧版装的库也一样。是自己手工建表又登记了日志的，把建表与登记写成一份迁移放进商城的目录，照下文重新生成它的基线；表不要了就删表，再删掉它在 `rx_sync_entity`、`rx_change` 与 `rx_change_history` 里的行                                           |
| `rx_team` SQL 没装齐                    | 平台对象齐全，`rx_team` SQL 只装了前几个文件或一个都没有（首次安装在平台事务结束之后、`rx_team` SQL 阶段中途中断，或阶段 A 之前装的库）；判定依据写明 `team SQL n/7` 与缺的文件                                                                            | 同「已装好」走**升级**：`rx_team` SQL 每个文件都可以重复执行，重跑全部就接着装完。只重跑产品迁移（`rerunProductMigrations`）在这个起点上拒绝                                                                                                                                                                                                                                                                  |
| 阶段 M 之前装的库（`pre-team-members`） | `admin_private.memberships` 还是表，或还有 `admin_private.invitations`                                                                                                                                                                                     | 停止并报告判定依据，库里没有任何变化。成员与邀请不原地搬迁，**从零重建**（D-31、D-42 第 4 项）                                                                                                                                                                                                                                                                                                                |
| 阶段 C 之前装的库（`pre-team-storage`） | 还有阶段 C 搬进 `rx_team` 的任何一张存储表：`admin_private` 的 `commits`、`commit_changes`、`refs`、`prs`、`candidates`、`reviews`、`policies`、`schemas`、`record_keys`，或 `public` 里的主干记录表                                                       | 停止并报告判定依据，库里没有任何变化。存储不原地搬迁，**从零重建**（D-31、D-42 第 4 项）。阶段 C 与 E1 装的库判定为「已装好」，但安装集核对会把阶段 E2 不再建的三个对象报成多出来的，同样从零重建                                                                                                                                                                                                             |
| 只装了产品迁移                          | 有 `admin_private`，没有平台对象                                                                                                                                                                                                                           | 停止并报告判定依据，库里没有任何变化。不原地补装（系统表脚本的整库授权会落到已有的 Admin 对象上），**从零重建**（D-31：产品没有存量部署）                                                                                                                                                                                                                                                                     |
| 平台对象装到一半                        | 只有系统表、缺函数；或者平台是这一版，却没跑生产权限脚本（行级安全关着）；或者有 `rx_team` SQL 而没有平台对象                                                                                                                                              | 停止并报告，不再执行系统表脚本；从零重建，误跑系统表脚本的库按下面的恢复顺序处理                                                                                                                                                                                                                                                                                                                              |
| `public` 里有安装集之外的对象           | 没有 `admin_private`，`public` 里有平台对象之外的表、视图、序列或函数：别的应用、平台的测试夹具（03）或 demo 的 SQL，不论有没有平台对象                                                                                                                    | 停止并报告这些对象，不执行任何平台脚本：系统表脚本的整库授权会落到它们上面，升级还会把别的应用对授权函数与分区函数的覆盖换掉。装到空的 Supabase 项目里                                                                                                                                                                                                                                                        |

生产权限脚本要在 Realtime 建好 `realtime.messages` 之后才能执行，安装步骤在 Realtime 没就绪时直接报错。产品迁移覆盖平台的三个函数：协作包换掉授权函数 `rx_caller_grants()`（只在 `202611290001_team_grants.sql` 里定义一次，同时给出 `team:<…>` 与 `team:<…>:app:<…>` 两种作用域，全量重跑时没有空窗），商城换掉分区函数 `rx_caller_buckets()`（`202612130281`：访客得到 `public`，登录账号另得到自己的 `user:` 区与自己持有 read 的工作台，分区键就是作用域键 `team:<团队>:app:<应用>`，`team:<…>` 作用域不是分区）与变更历史的编辑判定 `rx_caller_can_edit()`（`202612130286`：订单副本的变更历史不对用户开放）。

**升级窗口**：平台的日志函数与工具函数脚本会把这三个函数换回平台默认，这一段**不是只少权限**：成员失去工作台的授权与分区，但平台默认的授权函数不核对邮箱验证，邮箱未验证的账号拿到自己个人分区的读写（能写购物车）；平台默认的编辑判定把订单副本的变更历史交给用户，看得到处理订单的成员。所以安装步骤升级装过产品迁移的库时，在平台脚本的**同一个事务**里按原样重建这三个函数：工具函数脚本之后立即重建，重做日志与生产权限脚本排在它们后面，最后放回它们的执行权（按原来的顺序），事务结束之后的任何时刻都是产品的版本，之后再全量重跑产品迁移；中途某个产品迁移失败时，覆盖仍是产品的版本。**手工执行平台 SQL 时**没有这层保护：要么照同样的次序在同一个事务里重建这三个函数，要么紧接着重跑产品迁移，重跑之前上面两处放宽都在（ADMIN-US-281 AC#5 的状态，安装集核对报出三个函数都不是产品的版本）。

**从旧版平台升级**（平台 US-250，推送日志由服务端按真正改到的行写）：平台 SQL 是旧版的库，照常跑一次安装就升好。比平常的升级多做一件事：照业务表把日志重做一次，并给升级之前推过的改动补上推送回执，设备再推一次也认得出来。重做时输出里会有一行 `rx: tables and columns were taken as they are, this command had no script of entityTablesSql()`，不用管：模板的表和列都由产品迁移建好，用不着平台的那份补齐脚本。

- **当成停机来安排**：平台脚本的事务一开始就把 `public` 里的表一次锁齐，事务结束之前这些表读和写都在等，部署方自己加的表也一样；在 Supabase 上，登录、刷新令牌、上传文件也在等。小库一两秒；旧日志多的，每一万条大约三四秒，先在预演环境用同样大小的数据量一次，生产上选没什么人用的时候。连接的角色设了语句时限也不要紧：安装在事务开头写 `SET LOCAL statement_timeout = 0`，只对这个事务有效。平台已经是这一版的发布也会这样锁一下，通常一两百毫秒。
- **那一刻正在跑的请求**有的会报一次错，不丢东西：推送由客户端自动再推一遍；用户端的下单留在本机，下一轮再发；后台的订单操作以同一个幂等键自动重发，还是没有答复就标成结果待确认，下次推送时核对；拉取下一轮补上。等得太久的按各自的时限报超时（Supabase 默认八秒），也在下一轮补上。
- **有人一直占着表**（没结束的事务、长查询、正在备份）：等满一分钟就停下来，报 `other sessions kept using the tables for a whole minute, nothing was changed`，库里什么都没改。让那个会话结束，再跑一次安装。
- **平台事务结束之后**，`rx_team` SQL 与产品迁移逐个文件执行，每个文件一个短事务，平常的发布也是这样。有人在用的库上，某个文件可能被数据库当成死锁退掉：安装只把那一个再执行一遍，输出里有一行 `<文件名>: deadlock with other sessions`。连着十遍都这样才报 `deadlock detected` 停下来：前面的都已生效，再跑一次安装就接着装完。
- **停下来等人看**：旧日志里有表里对不上的内容（例如设备推过表里没有的列），或者有登记了日志的表没分区、又不是登录账号都能读，安装就停下来逐条列出，整个事务回滚，库里没有任何变化。模板自己的表都由产品迁移建、都有分区，一般碰不到；自己加过表的部署先看这一条；登记了日志、安装基线里却没有的表，更早就停在判定起点那一步（见上表 `unknown-application`）。看过之后，只在下一次运行里设 `ADMIN_INSTALL_CHANGE_LOG_FILL='public.items."giftNote",public.items.size'`（把旧日志里的值填回这几列，名字照报错里印的抄，逗号隔开；整段用单引号包，列名上的双引号才留得住）与 `ADMIN_INSTALL_CHANGE_LOG_CONFIRMED=on`（列出来的每一行都照数据库现在的样子就行）之一，或都设。安装不替人确认：没有分区的日志登录账号都读得到，确认之后那些表的每一行都会写进去。
- **换下来的旧日志**在 `public.rx_change_before_rebuild`，客户端读不到。这张表在，就是日志已经重做过：不要删它，删了下一次安装会把日志再重做一遍。推送回执 `public.rx_push_receipt` 也不要删：删了，设备再推一次以前推过的改动就认不出来，会写第二遍。

产品迁移给一张表登记日志一律经 `admin_private.ensure_sync_registration(<表>, <实体>)`：没登记过就登记；登记表里的映射、分区列与表上的两个日志触发器都与预期一致时什么都不做（平台的登记函数每次调用都会改写这个实体已有日志的时间戳，每次发布全量重跑时不能直接调用它）；登记过而有偏差时迁移失败并指出是映射、分区列还是触发器。确认偏差之后由部署方显式执行 `SELECT admin_private.repair_sync_registration(<表>, <实体>)`。

**装进已有业务的库**（宿主模式，`ADMIN_INSTALL_MODE=host`）：上表的判定只用于库归后台独用的安装。装进别的应用的库时平台的日志 SQL 由宿主自己装、自己升级（是旧版时安装停下来，写出宿主先按什么次序执行哪几份；执行时宿主自己的表也会锁住，同样当成停机来安排），只装 `rx_team` SQL 与协作包的迁移，核对用另一份基线 [`supabase/install-baseline-host.json`](../../packages/rx-collaboration/supabase/install-baseline-host.json)，步骤见[协作包 README](../../packages/rx-collaboration/README.md#装进已有业务的数据库)。它由 `install-host.integration.spec.ts` 带同一个变量生成；下面这份基线变了时两份一起重新生成。

**安装集核对**（`pnpm -C rx-admin-template exec rx-admin-collaboration --verify-install`，`--install` 装完自动做一次）把库里的 `public` 与 `rx_team` SQL 的 `rx_team` 模式同登记的基线逐项比对（协作包的 [`supabase/install-baseline.json`](../../packages/rx-collaboration/supabase/install-baseline.json) 加上商城的 [`shop/install-baseline.json`](../packages/shop-server/shop/install-baseline.json)），有偏差时逐表、逐函数、逐角色指出：平台对象与 `rx_team` SQL 的对象是否齐全、有没有多出来的表与函数（测试夹具、demo 的 SQL）；四个覆盖是不是产品迁移的版本（装了平台默认的授权函数 08 时指出授权函数不是产品的版本，单独重跑 03 时指出平台的邀请预览又没有准入了）；读取判定与邀请预览都问的两道准入（`admin_private.caller_verified()`、`admin_private.invitation_preview_admitted()`）在不在、定义是不是产品迁移的版本；访客（`anon`）、登录账号（`authenticated`）、专用角色（`admin_collaboration`）与平台命令入口的角色（`rx_team_commands`）能执行的函数、对每张表与视图的权限（客户端能执行的 `rx_team_*` 函数按允许名单逐个报出多出来的、缺了的与访客能执行的；Admin 挂在平台成员表与邀请表上的五个触发器与平台的邀请组合触发器 `invitations_permission_sets` 缺了、调用的函数不对、不对普通会话生效，或定义（时机、事件、`WHEN` 条件）、调用的函数的定义与基线的 `memberGuards` 不同，这些函数再依靠的协作包函数（例如 `admin_private.host_owned_team()`）缺了或定义不同，访客或登录账号对 `rx_team` 模式与它的表有任何访问（模式的 USAGE、表与序列的权限、列权限），以及有工作台的 `team_id` 在 `rx_team.teams` 上存的成员规则不是 Admin 的版本，都逐条报出；六个成员与邀请命令开着而这些守卫有偏差时另报一条 `member commands open without Admin guards`）；安装集建的两个角色在不在、继承与绕过行级安全的属性、专用角色加入 `rx_team_commands` 的成员资格是否带继承；每张表与视图上的触发器在不在、是否生效、调用的函数与时机（含产品挂在平台日志表上的 `admin_reject_branch_log`、`admin_guard_pushed_log`，挂在推送回执与客户端编号两张表上的 `admin_count_cart_push`、`admin_lock_cart_client`、`admin_note_cart_client`）；每张表的行级安全开关与策略（含 `realtime.messages` 上的频道策略）。平台 SQL 是旧版时只报这一条、写明旧在哪里，升级之后再逐项核对。`note:` 开头的是提示，不算偏差。基线随安装集变化（新增迁移、平台 SQL 升级），重新生成：

```bash
# 在仓库根。两条都先建平台包：用例读它们的 SQL 与构建产物
(cd packages/rx-collaboration && ADMIN_UPDATE_INSTALL_BASELINE=1 pnpm exec vitest run --config vitest.integration.config.mts src/server/install.integration.spec.ts)
(cd rx-admin-template/packages/shop-server && ADMIN_UPDATE_INSTALL_BASELINE=1 pnpm exec vitest run --config vitest.integration.config.mts src/server/shop-install.integration.spec.ts)
```

第一条重写协作包自己的那一份，第二条重写商城的。只改了商城的迁移时跑第二条就行。评审时逐行看基线的差异：多出来的执行权与表权限就是新开的口子，`memberGuards` 里触发器的定义或函数摘要（含它们依靠的函数）变了就是成员命令守卫的含义变了。平台改了 04 的邀请组合触发器或它的函数时，安装在 04 的事务里按旧的基线报错；重新生成的那次运行先在一个回滚的事务里按 `rx_team` SQL 现在的样子读出平台建的触发器的定义，再安装、再写基线。

**误跑系统表脚本之后的恢复顺序**（平台的升级指引要求升级时不重跑它）：系统表脚本末尾对 `public` 已有的表与视图整库 `GRANT ALL`，并关掉 `rx_change`、`rx_branch`、`rx_backend` 的行级安全。`admin_*` 投影有拒写触发器（ADMIN-US-279），产品表有行级安全，Admin 自己的数据守得住；平台的这三张表在这一段没有技术上的兜底：访客与任何登录账号读得到全部分区的日志元数据，能改日志、远端身份与日志登记表。

平台还是旧版的库（安装的起点是 `platform-outdated`）立即跑一次安装就好，升级的最后一份就是生产权限脚本，放宽的一并收回；这一版的权限脚本单独在旧版平台上跑不了。跑完接着做下面的第 3 步。平台已经是这一版的库按这个次序恢复：

1. 立即在一个事务里重跑平台的生产权限脚本 `docker/sql/production/rx-change-grants.sql`（收回平台对象的放宽，打开三张表的行级安全）；
2. 重跑全部产品迁移，协作包的与商城的（`pnpm -C rx-admin-template exec rx-admin-collaboration --install`，带上商城的目录；库此时已回到「已装好」，走升级）；
3. `verify-install` 通过之后**比对数据**：这一段里日志、远端身份与日志登记表可能已被改动，只看结构恢复不够。远端身份被改过时客户端会判定远端已重置而停止拉取。

**已知并接受的残余**（推荐处置，登记在安装集基线里，多出来时核对会报）：

- 访客探得到 Admin 私有表的元数据：平台的行级安全自检函数 `rx_check_rls` 对访客开放，能问出 `admin_private` 里某张表是否存在、是否开着行级安全，读不到数据；表结构随模板源码公开，探到的不比源码多。
- 专用角色 `admin_collaboration` 经默认执行权能调用一批平台函数（基线里逐个列出）：它是服务端的可信凭据，本来就能写全部私有表。
- 登录账号能用平台的存在性探针确认日志表里一条记录存在（对订单的影响归 ADMIN-US-284）。

迁移按文件名顺序执行，每个文件自带事务且幂等。`pnpm nx run rx-admin-template:migration-check`（ADMIN-US-217 AC#1、ADMIN-US-281 AC#8）在**干净的**栈上按安装清单连续安装两次（第二次走升级，含产品迁移的全量重跑）：第一次之后导出整库结构（`pg_dump --schema-only`，含 RLS 策略、授权、函数与 Realtime publication；去掉 Realtime 按天自建的消息分区），写入一份数据（初始化工作台，再由初始管理员经订单命令建一张订单，日志表里因此有工作台分区的日志行，数据比对比的是真的日志），第二次之后再导出，断言第二次不报错、两次导出逐字节相同、目录查询（RLS 开关、策略、表与列授权、函数、publication 成员、专用角色属性）相同、数据摘要（产品表与平台的日志登记表、日志表、推送回执、客户端编号、远端身份等表，含时间戳）不变；两次安装之后协作包的安装集核对都没有偏差（`installSetVerified`，有偏差时逐条打印；`rx_team` SQL 是否齐全、客户端能执行的 `rx_team_*` 函数是不是允许名单、`rx_team.teams` 上的成员规则都在这项核对里）；ADMIN-US-290 阶段 A 另核对：`rx_team_commands` 在且专用角色经继承的成员资格加入它；初始管理员的授权快照同时含 `team:<…>` 与 `team:<…>:app:<…>`，读得到自己的订单、购物车、`rx_team_members()` 的成员列表与引用投影 `rx_team_refs`；第二次安装期间以初始管理员身份不停读那张订单，没有一次被拒或读到空。ADMIN-US-290 阶段 M 另核对：经 PostgREST 走一遍邀请、接受、降级、退出，另发一份自定义权限的邀请被服务端拒绝，Admin 审计依次多四条且不含明文邮箱、受邀人收到「角色变更」通知、修订号与审计数各加四（`memberCommandsAudited`）。另核对产品表全部开着 RLS、都不在 `supabase_realtime` publication 里（失效通知走 Broadcast）、`realtime.messages` 上恰好三条频道策略（平台的日志通知策略与 `rx_team` SQL 05 的 `rx:team:` 频道两条）、`public` 里每个 `admin_*` 视图恰好有一个生效的拒写触发器（`readOnlyGuardOnEveryProjection`，失败时列出视图名，见下文「只读投影与误授权」）。

安装过程自己的演练不在这个命令里，它们只要一个临时库，随集成用例跑，不必起预演栈：注入失败整体回滚、升级期间成员命令的守卫一直都在、只做一半的升级与误跑系统表脚本之后的恢复，在协作包的 [`install-window.integration.spec.ts`](../../packages/rx-collaboration/src/server/install-window.integration.spec.ts)；直接重跑或篡改 `rx_team` SQL 之后的恢复在 [`install.integration.spec.ts`](../../packages/rx-collaboration/src/server/install.integration.spec.ts)；带着商城的库出错之后的恢复在 [`shop-recovery.integration.spec.ts`](../packages/orders/src/shop-recovery.integration.spec.ts)。

干净栈的做法：

```bash
pnpm nx run rx-admin-template:local-down -- --volumes
pnpm nx run rx-admin-template:local-up
pnpm nx run rx-admin-template:migration-check
```

结果目录里的 `product-schema.sql` 含 `public`、`admin_private`、`rx_team` SQL 的 `rx_team`（ADMIN-US-290 起）与 `realtime.messages` 上的策略：装了平台的日志 SQL 之后，`public` 里同时有平台的表与函数，结构基线因此覆盖整个安装集，平台 SQL 每次升级都要重新取基线。可以拿真实项目的同一份导出与它比对，发现结构漂移。

### 只读投影与误授权（ADMIN-US-279）

浏览器读协作数据经 `public` 里的 `admin_*` 只读投影。投影以属主身份读 `admin_private` 的表，大半按 PostgreSQL 的规则本可以直接更新；迁移 `202612120279_read_only_projections.sql` 给每个投影挂上拒写触发器 `reject_write`（`INSTEAD OF INSERT OR UPDATE OR DELETE`，按行），插入、更新、删除一律以权限错误拒绝：SQLSTATE `42501`，消息 `admin projections are read-only`，经 PostgREST 是 403（访客 401）。所以**投影只读不依赖表权限**：即使有人对 `public` 整库授权，登录账号与访客也改不了成员、邀请、审核与通知。三张产品表（`admin_changes`、`admin_audit`、`admin_workspace_versions`）不是视图，由行级安全守住：只有读策略，插入被拒，更新与删除命中 0 行。平台的分支头投影 `rx_team_refs`（主干头与各分支的头，可读成员能读）也在 `public` 里：客户端只在推送要登记分支时读它一次，主干头仍取自 `admin_workspaces`；浏览器够得着它，而平台自己只靠表权限挡住经它的写入，所以 `202612200290_team_storage.sql` 给它单独挂上同一个拒写触发器（名字不以 `admin_` 开头，按前缀的遍历不含它）；主干记录在平台的 `rx_team.records`，`public` 里没有它的表或视图。引擎以专用角色直接写私有表与平台的存储，不经投影，不受影响。

- **误授权的来源**：平台的系统表脚本 `docker/sql/01-rx-system-tables.sql` 末尾对 `public` 里已有的表与视图整库 `GRANT ALL`。安装步骤只在空库的首次安装里执行它，并与生产权限脚本同一个事务；**不要对已有的 Admin 库执行它**。排障时的手工 `GRANT` 同理。
- **误授权之后的恢复办法**：先在一个事务里重跑平台的生产权限脚本，再按安装顺序重跑全部产品迁移：协作包的在前，商城的在后（`pnpm -C rx-admin-template exec rx-admin-collaboration --install`，带上商城的目录）。漏掉商城那一份，订单与购物车几张表放开的权限就收不回来。平台还是旧版的库直接跑安装。见上文「误跑系统表脚本之后的恢复顺序」。各迁移对投影与产品表的 `REVOKE` 把放开的表权限收回，拒写触发器期间一直在，收回之前也写不进去；平台日志表、分支表与远端身份表的放宽由生产权限脚本收回。
- **新增投影**：新建或先删后建一个 `admin_*` 视图的迁移，要在同一个迁移末尾调用 `SELECT admin_private.guard_projection('public.<视图>')`，并把视图名登记进 `admin_private.own_projections()`（迁移 `202612120279_read_only_projections.sql`，漏了单测会失败）。`CREATE OR REPLACE VIEW` 不丢触发器；先删后建会丢。迁移核对读 `admin_private.unguarded_projections()`，有漏挂的视图就失败并列出视图名。
- **验收**：`pnpm nx run rx-admin-template-fullstack-e2e:e2e:guard` 新起一个按安装清单装好的一次性 Supabase 栈（与三端全栈用例同一个入口脚本，跑完整栈 `down -v`，不碰本地预演栈），由角色夹具建工作台与五个角色账号，管理员与只读成员以真实验证码会话登录；以迁移所有者模拟误授权（只发上面那几条 `GRANT`，不执行平台脚本本身），经网关的 PostgREST 以只读成员与访客对每个 `admin_*` 投影与三张产品表各发插入、更新、删除，断言全部被拒或命中 0 行、只读成员改不了自己与管理员的成员行、授权函数仍只给 read、`admin_private`、`rx_team` 与产品表的内容摘要不变；最后按上面的恢复办法先重跑生产权限脚本、再依次重跑协作包与商城的迁移，核对 `anon`、`authenticated` 对投影与产品表已没有写权限，跑完的安装集核对把关平台表。第二条用例对商城的五张表再做一遍（ADMIN-US-293 AC#5），恢复之后逐条比对 `public` 里表、视图与序列授给 `anon`、`authenticated` 与所有人的权限。它对整个栈做误授权，所以只在自己的入口里跑，不与浏览器用例同栈并行；CI 里是部署验收工作流的 `guard drill`，只跑它：`gh workflow run admin-deploy-acceptance.yml --ref <分支> -f job=guard`。数据库层的同一套矩阵（另含平台的 `rx_team_refs`）在协作包的集成用例 `read-only-projections.integration.spec.ts` 里。

### 商品与公开投影（ADMIN-US-282）

商品（`catalog/CatalogItem`）是工作台实体，只经变更请求进主干：有 edit 的成员在分支上改、推送、请求合并，进主干要 merge。合并事务逐行写平台的主干记录表 `rx_team.records`；迁移 `202612130282_public_catalog.sql` 在这张表上挂两个触发器：

- `check_catalog_item`（BEFORE）：商品的记录标识只收规范的小写 UUID，并且跨工作台唯一（认领表 `admin_private.catalog_item_ids` 的主键保证，内部商品同样占用标识）。违反时合并整体回滚，命令入口报出「商品的记录标识必须是规范的小写 UUID」或「商品的记录标识已被别的工作台占用」。
- `publish_catalog_item`（AFTER，与合并同一个事务）：只把**部署的那一个工作台**（按 `team_id`、`app_id` 排序的第一个，与客户端进入的同一个）主干上可见范围为 `public` 的商品写进只读的公开投影 `public.published_catalog_items`（记录标识、名称、分类、售价）。可见范围缺失按内部处理；只改成本价、或只改内部商品的合并不写投影，不产生对外可见的事件。

公开投影开着行级安全、只有读策略，访客与登录账号都只读得到这四列；成本价、内部商品与工作台标识不出工作台。公开过又撤下（改为内部或删除）的商品在 `public` 分区的日志里留一条只有记录标识的移除事件，供已经拉取过的访客副本删掉这一行，看不出是改为内部还是被删除。

- **修复**：每次执行安装步骤，迁移都按差集让投影回到与主干一致（只增删改不一致的行，本来一致时不写任何东西、不改时间戳），兼作已有主干数据的回填。部署方清理遗留的多余工作台之后，下一次发布按新的「第一个工作台」修复。
- **存量冲突**：装上这个迁移之前主干上已有跨工作台同标识的商品、或标识不是规范写法的商品时，迁移失败并报告标识与所在的工作台，不改写、不删除任何记录；由部署方清理之后重跑。
- **排队**：平台用一把全库锁保证日志顺序等于事务完成的顺序。发布公开商品的合并从写第一行投影到事务完成这一段，会让订单命令与购物车写入排队，反之亦然；合并在事务末尾才写主干记录，正常窗口很短。

### 订单、购物车与下单（ADMIN-US-284～287）

订单不经变更请求，只经服务端命令写入（D-37）。迁移 `202612130284_orders.sql` 建订单与订单项 `public.admin_orders` / `public.admin_order_items`（按工作台分区 `team:<团队>:app:<应用>`，登记日志，对登录角色只有读策略，访客读不到），唯一的写入口是 `public.admin_order_command(jsonb)`：

- 发起人必须就是调用者（换号之后旧账号记下的操作一律被拒，删除也一样，以权限错误报出、不记回执）；没有这个工作台的 edit 同样以权限错误报出。
- 幂等键：同一个键重发返回原回执，不重复生效。生效与按规则被拒（`not_found` 云端已不存在、`stale` 已被他人修改、`invalid` 不合规则、`state` 状态不允许、`forbidden` 要 manage）都以回执返回并记在 `admin_private.order_receipts`。
- 改单与删除带所基于的修订号；确认、完成、取消与处理备注按状态机裁决（待处理 → 已确认 → 已完成，待处理与已确认可以取消）。
- 用户下的订单（来源 `customer`）明细与金额不可改，成员的命令不接受来源与下单人；只有已取消的用户订单能删除，且要 manage，订单副本随之删除。
- 上限在 `admin_private.order_limits`（每张订单的订单项行数、单行数量）。

用户端的购物车 `public.storefront_cart_items`（迁移 `202612130285`）直写在登录用户自己的个人分区 `user:<用户>`：只有本人读写，写后的行记在本人名下；行数、单行数量与每分钟写入次数的上限在 `admin_private.cart_limits`，超出时以权限错误按记录拒绝。行标识由账号自己的购物车密钥（`public.storefront_cart_key()` 只交给本人）与商品派生，别的账号算不出。下单与取消是 `public.storefront_place_order(jsonb)` / `public.storefront_cancel_order(jsonb)`（迁移 `202612130286`）：邮箱已验证、发起人就是调用者；先写订单、拿到平台的日志锁，再在锁内核对每件商品仍在公开投影里、单价等于当前售价，不公开与不存在的商品同一种拒绝；待处理的订单数与最近 24 小时的下单次数的上限在 `admin_private.checkout_limits`。订单副本 `public.storefront_my_orders` 是用户个人分区里的只读副本，由命令经 `admin_private.order_changed()` 在同一个事务里维护，每次执行安装步骤按差集修复。

**用户端的部署**（ADMIN-US-283）：用户端是另一个静态产物（`rx-admin-template-storefront:build`，第 5、6 步随三端一起构建与发布），运行时从同一个 `/collaboration-api/config` 读公开配置，从商城服务的 `/shop-api/catalog/manifest` 与 `/shop-api/catalog/snapshot` 读公开目录的版本清单与共享快照（根 US-248，ADMIN-US-293），不调用协作命令，其余请求直连 Supabase。两个目录地址带共享缓存的响应头（清单 `s-maxage=30`，快照 `s-maxage=3600`）：前面的 CDN 或反向代理按它缓存时，访客的这两次请求大多不到商城服务；不缓存也照常工作，只是每次都由它经 PostgREST 读一次。它可以单独一个源，也可以与管理端同源、放在一个子路径下（例如 `/shop/`，构建时加 `--baseHref=/shop/`）：它的离线外壳注册在自己所在的目录、缓存前缀与管理端不同，管理端外壳的导航回退只认工作台的路由、静态资源只认管理端产物的位置（站点根下的文件与 `assets/`、`sqlite-wasm/`、`media/`），两边互不顶替；子路径不能与工作台的路由或这三个产物目录同名。本地预演用的是子路径：三端每个站点的 `/shop/` 下，第 7 步对预览、第 8 步对切换后的当前版本核对它（第 3 节）；全栈用例的同源端口也按这种部署托管（`browser-server.mjs`，用户端按 `build-e2e-shop` 构建）。托管上线的做法见第 10 节第 10 条。

**已知并接受的残余**：登录账号能用平台的存在性探针 `rx_existing_ids` 确认订单表里某个记录标识是否存在，读不到任何字段；订单的记录标识是随机的，从不公开。购物车行的标识别人算不出，探针对它不构成泄露。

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
\`pnpm -C rx-admin-template exec rx-admin-collaboration --set-quota\`（迁移所有者连接，需要 \`ADMIN_TEAM_ID\`、\`ADMIN_APP_ID\`，可选 \`ADMIN_RELEASE_ID\`），审计里执行者显示为「部署方」。
配额到顶之后的出路只有部署者提高配额：管理员与成员都改不了，也不能删除版本。提高之前先在更大的规模上复跑规模基准。目标规模（主干 5 万个版本）的复测（ADMIN-US-248 AC#1）
已完成，门槛项都在预算内，见[规模复测记录](../requirements/plans/workbench-scale-verification.md)；对外声明支持的规模以达标档为准，一次合并声明 5000 条记录。

## 6. 健康检查与监控

**健康检查**：Node 入口与 Edge Function 都提供 `GET /health`（不要求令牌；经静态站点是 `/collaboration-api/health`）。并行探测数据库（以命令入口自己的连接池、专用角色读一行工作台行：连通、认证与授权都在其中）与 Auth（带公开 key 访问 `<SUPABASE_URL>/auth/v1/health`），每项 3 秒时限：

```json
{
  "checks": { "database": { "status": "ok", "latencyMs": 16 }, "auth": { "status": "ok", "latencyMs": 4 } },
  "entry": "edge",
  "release": "r20261118-062816-121bbf2",
  "status": "ok"
}
```

全部可用回 200，任一不可用回 503，并给出该项的 `reason`（`timeout` / `error` / `status`）与可公开的 `code`（SQLSTATE、系统错误码或 HTTP 状态）；不带连接串、密钥、令牌或错误原文。

**错误监控**：命令入口里的未处理错误（请求处理中抛出的非业务错误，回 500 `internal`）与连接池里空闲连接的错误交给可插拔的上报器（公共包 `@aiao/error-reporting`，`packages/error-reporting`）：

- 控制台上报器总是开着：每条一行 `AIAO_ERROR <JSON>`，写进函数日志 / Node 进程的标准错误，由平台的日志汇收集；
- 配置了 `ADMIN_ERROR_REPORT_URL` 时另发 HTTP 收集器（JSON POST，2 秒超时；投递失败只记一行 `AIAO_ERROR_DELIVERY_FAILED <原因>`，不带收集器地址）。本地预演发给 `collector`（4505，`GET /events` 读回），生产换成真正的监控服务；
- 报告只带时刻、入口、发布 ID、来源（请求或连接池）、请求的方法与路径（不含查询串、请求头与请求体）、命令的操作 ID（读到请求体之后才有，凭它与客户端看到的那次失败对上）、错误名、消息、SQLSTATE、详情与堆栈，包装过的错误另带原错误的前四项，**全部先脱敏**：JWT（access token 与 API key）、`Bearer` / `Basic` 凭据、`sb_secret_` / `sb_publishable_` key、URL 里的口令、`token` / `password` / `secret` / `apikey` / `otp` 等键值、邮箱（含受邀邮箱）、32 位以上的十六进制串（令牌摘要）与 6～10 位数字（验证码）；保留 UUID 标识、SQLSTATE 与压缩产物里的堆栈行列号。SQL 文本与绑定参数从不进入报告。单测见 `packages/error-reporting/src/reporting.spec.ts`。

**演练**：`pnpm nx run rx-admin-template:monitor-drill`——健康检查（直连网关与经三端改写）、停连接池与停 Auth 时的 503 与恢复、以迁移所有者临时装一个让分支写入抛出「带分支名（一个邮箱）、6 位数字与令牌形状串」异常的触发器，再以真实会话发一条登记分支的命令：断言是 500 `internal`、收集器与函数日志有这次报告、发布 ID 与路径正确、任何地方都不含 access token、验证码、那个邮箱与密钥原值；成员与邀请命令（ADMIN-US-290 阶段 M 起经 PostgREST 调平台 RPC，不经命令入口）另装一个让平台邀请表写入抛出不带业务内容的异常的触发器，以真实会话经 PostgREST 发邀请、以受邀人的会话拒绝一份真实的待接受邀请（请求体带明文邀请令牌，ADMIN-US-245）：断言各是确定失败（400、SQLSTATE `P0001`），数据库与 PostgREST 这段时间的日志里有这两次错误、不含 access token、受邀邮箱、明文邀请令牌与它的摘要和密钥原值，最后删掉两个触发器。

其余要监控的（生产）：Realtime 的 `realtime.send` WARNING（它不抛错，客户端靠修订号跳号补齐）、`realtime.messages` 的分区清理、Supavisor 的排队与连接数、Edge Function 的 546 / 503 比例与 CPU 时间、PostgREST 的 5xx。

## 7. 审计归档与保留期

- **回执**保留 30 天：期内用原操作 ID 重试返回原结果；过期回执由之后的写事务顺手清理（最旧的先清：Admin 专属命令的每个写事务至多 20 条，平台命令的至多 100 条），过期后同一 ID 按新请求裁决。推送、变更请求与主干保护的回执在平台的 `rx_team.commit_operations` 与 `rx_team.pull_operations`，Admin 专属命令的在 `admin_private.operations`。
- **通知**不修剪，按用户分页读取（工作台页只带最近 50 条与未读总数）。
- **审计归档**（迁移 `202611180003_audit_archive.sql`）：热表 `public.admin_audit` 里满足策略的事件由迁移所有者分批移入归档表 `admin_private.audit_archive`（每列原样保留，含原 seq），只读投影 `public.admin_audit_events` 合并两张表（审计游标按它查），分页与最近一窗经读取函数 `public.admin_audit_page()`：两张表各自按 seq 倒序、带上限地取再合并，每页读的行数只与页大小有关。审计分页、最近一窗与按变更请求 / 线程筛选照常读得到归档的事件，审计总数不变。投影与读取函数自 `202612060259_audit_log.sql`（ADMIN-US-259）起在那里定义：审计页按类别（展开成动作名，至多 32 个）与操作者筛选，筛选在服务端执行，两张表各有按动作、按操作者、按操作者加动作的索引，按动作筛选时每个动作各自带上限地取再合并，每页读的行数只与页大小和所选动作数有关；读取函数与投影都不返回升级前写下的订阅与标记通知已读（两张表的部分索引不含它们，不带筛选与只按操作者时沿部分索引读）；热表 `public.admin_audit` 的行级策略 `admin_audit_read` 在成员资格之外同样排除这两种动作（迁移 `202612100259_audit_hot_read_policy.sql`；策略的创建语句从 `202611160001` 移到那里，整套按名称顺序或倒序重跑都停在同一条），登录成员直接读热表也读不到热表里的这些存量行。自 ADMIN-US-259 步骤三起审计详情按命令的白名单收录（`src/server/audit-details.ts`），不收评论正文、说明、令牌摘要、邮箱、版本内容、数据模式清单与冲突选择，人只记写入时算出的脱敏邮箱；同一条迁移把存量发起讨论、回复与编辑评论事件详情里的正文删去（两张表，只删 `details.body` 一个键，不能恢复，这条迁移因此记为不可回滚）。集成测试以 auto_explain 数每页读的行数（被过滤掉的行一并计入），带统计信息时游标经投影按主键查。（预演发现：直接经 security_barrier 投影分页时排序与上限推不进 UNION ALL 的两支，5 万条审计每页约 0.2 秒并随总量线性增长，因此改走读取函数；集成测试以 auto_explain 数出每页扫描的行数不超过两页。）策略二选一或同时给出，满足任一条件即归档：

  ```bash
  ADMIN_OWNER_DATABASE_URL=… ADMIN_AUDIT_ARCHIVE_AFTER_DAYS=90 ADMIN_AUDIT_KEEP_LATEST=20000 \
    pnpm -C rx-admin-template exec rx-admin-collaboration --archive-audit
  ```

  每批至多 `ADMIN_AUDIT_ARCHIVE_BATCH`（默认 5000）行、一个短事务，重复到一批不满为止，重跑幂等。生产可在 Supabase 上用 pg_cron 定期执行同一个函数：`SELECT cron.schedule('admin-audit-archive', '17 3 * * *', $$SELECT admin_private.archive_audit(interval '90 days', 20000, 5000)$$);`（一次调用一批；积压时按批多跑几次）。上一版前端只读热表，**归档要在读 `admin_audit_events` 的前端上线之后再启用**。

`pnpm nx run rx-admin-template:retention-check`（AC#6）在一个工作台里写入预设规模（回执 2 万条在保留期内、5 千条已过期，审计 5 万条分布在 180 天，通知 1 万条；可用 `RETENTION_*` 环境变量调整），测普通命令（发评论、标记已读、订阅，各 100 次）经网关的 p95 耗时（预算 50 ms，另记中位数与最大值）与工作台页经 PostgREST 的体积（预算 50 KB），验证保留期内重试返回原结果、超期按新请求裁决、过期回执被清理，再按策略归档并断言归档前后全部审计分页、最近一窗与按变更请求筛选逐条相同，归档后再测一次。

普通命令的耗时每种先测一组 100 次，服务端 p95 不超过 50 ms 就通过。超过时不马上判：机器的磁盘会不时停住几十到几百毫秒，正等着落盘的命令跟着慢，与代码无关（依据与没有证实的部分见[普通命令的耗时](../requirements/plans/us290-verification.md#普通命令的耗时)）。这时：

- 每隔 5 秒再测一组，凑满 5 组，按各组 p95 的中位数判。停一次只影响一两组；代码变慢则组组都慢，照样不通过。
- 补测的几组旁边有一条单独的数据库连接不停地做空事务，只等落盘，与产品的表和代码无关。一条命令超过 50 ms，扣掉空事务同时停住的时间又回到 50 ms 以内，这一条不算数，另做一条补上，每组最多补 50 条。停住时库里写下的 WAL 到了 1 MB，就可能是命令自己写停的，照样算数。

补测过的命令在结果里多一项 `groups`：每组的统计、逐条的服务端耗时 `serverMs`、没算数的命令 `setAside`（服务端耗时与其间磁盘停住的毫秒数）与空事务的耗时 `emptyCommits`；`server` 与 `endToEnd` 是据以判定的那一组。补测了还不通过时先看这两项：

- 某一组的 `setAside` 到了 50 条：磁盘一直停着，这台机器量不出来，换一台再跑。
- `setAside` 是空的、空事务也一直很快：要么代码变慢了，要么停在磁盘以外的地方（函数运行时、连接池、整台机器）。在同一台机器上用 `main` 跑一遍，两边都超出就不是代码的事。

对托管 staging 的复验（`--staging`）隔着公网，看不出磁盘，只补测、不做空事务。

## 8. 验收脚本一览

| AC  | 命令                                                                                                                                              | 内容                                                                                                             |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| 1   | `rx-admin-template:migration-check`                                                                                                               | 干净栈上迁移两次，结构导出与数据不变                                                                             |
| 2   | `rx-admin-template:deploy-local`、`failure-drill`                                                                                                 | 8 步发布；逐步注入失败，current 与函数都保持上一版                                                               |
| 3   | `rx-admin-template:env-check`、`secrets-check`                                                                                                    | 产物、仓库与容器环境里的密钥                                                                                     |
| 4   | `rx-admin-template:e2e-local -- --otp 20`                                                                                                         | 三端各一遍：真实发信（本地收件服务）、登录、验证码 20 秒过期后被拒、重新请求可用                                 |
| 5   | `rx-admin-template:e2e-local -- --project react --project angular --project vue --project rls e2e/collaboration.spec.ts e2e/deployed-rls.spec.ts` | 三端协作 e2e 打部署地址，加 PostgREST / Realtime 层的 RLS 矩阵，结果与发布 ID 一起记进 `.state/acceptance.jsonl` |
| 6   | `rx-admin-template:retention-check`                                                                                                               | 预设规模下的命令耗时、工作台页体积、幂等重试与审计归档                                                           |
| 7   | `rx-admin-template:monitor-drill`                                                                                                                 | 健康检查、依赖不可用、未处理错误的脱敏上报                                                                       |
| 8   | `rx-admin-template:rollback-drill`                                                                                                                | 发布新版 → 回滚 → 主干数据不丢、e2e 冒烟                                                                         |
| —   | `rx-admin-template:backup-drill`                                                                                                                  | 同一快照里整库导出并取数据摘要，恢复到新库逐表比对，之后删除演练库（ADMIN-US-270 AC#11）                         |

对部署地址跑 e2e 用协作包的「已部署目标」模式（`ADMIN_E2E_TARGET=deployed`，`rx-admin-template-fullstack-e2e:e2e-deployed`）：三端打部署出的前端地址，不起测试服务，只起夹具服务（`rx-admin-collaboration-e2e fixtures`）——账号与验证码经部署栈的 Auth 管理接口（service key），工作台经初始化步骤（迁移所有者连接），邀请与接受经部署栈的 PostgREST 调平台的成员与邀请 RPC（ADMIN-US-290 阶段 M）、令牌来自真实的验证码登录。service key 与所有者连接只在测试侧，由运行环境给出（`ADMIN_E2E_SUPABASE_URL`、`ADMIN_E2E_ANON_KEY`、`ADMIN_E2E_SERVICE_KEY`、`ADMIN_E2E_OWNER_DATABASE_URL`、`ADMIN_E2E_WEB_URLS`、`ADMIN_E2E_FIXTURES_PORT`）；对 staging 跑时由 CI 的密钥提供同样的变量。

ADMIN-US-270 在这张表之外另核对三件事：`env-check` 的 `configuration` 一节核对 JWKS 只有非对称公钥、access token 为 ES256 且有效期 10～15 分钟、命令入口拒绝共享密钥签的 HS256 令牌、`db-max-rows` 不小于 500、GoTrue 经 SMTP 发信且不自动确认邮箱（AC#1）；`e2e-local` 有用例被跳过或一条没跑就判失败，运行前后核对发布标识，三端都跑时做三端比对（AC#5、AC#6，回滚演练的冒烟同一口径）；`backup-drill` 演练整库备份与恢复（AC#11）。CI 的 `.github/workflows/admin-deploy-acceptance.yml` 在全新的预演栈上按顺序跑这九步（迁移核对、发布与失败演练、密钥与配置、验证码邮件、三端协作 e2e 与 RLS、规模与归档、监控、回滚、备份），`collect-evidence` 的输出目录整个作为制品上传，ADMIN-US-270 新增的备份演练以 `us270-` 开头。

协作包自己的两项基准 `benchmark-growth` 与 `benchmark-edge`（ADMIN-US-270 AC#7）不在部署验收里，`collect-evidence` 也不收它们：它们自己起临时容器，不碰预演栈，由平台仓库的基准工作流 `.github/workflows/admin-benchmark.yml` 手动跑（`-f job=collaboration`），报告在制品 `admin-collaboration-benchmark` 里。

`pnpm nx run rx-admin-template:collect-evidence` 把 `.state/` 里各项最近一次的结果写成可以入库的 JSON（每个 AC 一份），写完逐字节搜 `.env.local` 里的每个密钥，出现任何一个就删掉输出并报错。输出目录默认 `evidence/local-preview-<日期>/`，可用 `-- --out <目录>` 指定：目录不存在或为空就直接写；非空时只有在 `evidence/` 之下并加 `--force` 才先清空再写（所以同一天重跑要加 `--force`，已入库的证据不会被静默抹掉）；`evidence/` 之外的非空目录（包括拼错的 `--out`）一律报错退出、不删任何东西，`--out` 缺值也报错。

### ADMIN-US-290 切换后从零重建

ADMIN-US-290 阶段 E2 之前装的库不升级上来（第 4 节与第 5 节的起点判定），预演栈与托管项目都从空库重建。在预演栈上按这个顺序做一遍，本机内存有限时先停掉本地开发栈与别的一次性栈，不与全栈用例同时跑：

```bash
pnpm nx run rx-admin-template:local-down -- --volumes
pnpm nx run rx-admin-template:local-up
pnpm nx run rx-admin-template:migration-check          # 空库上安装两次，两次的结构导出逐字节相同
pnpm nx run rx-admin-template:deploy-local             # 发布 A：阶段 E2 起的第一个发布
pnpm nx run rx-admin-template:failure-drill
pnpm -C rx-admin-template exec rx-admin-collaboration --verify-install  # 要 ADMIN_OWNER_DATABASE_URL 与 ADMIN_INSTALL_APPLICATION（第 3 节）
pnpm nx run rx-admin-template:env-check
pnpm nx run rx-admin-template:secrets-check
pnpm nx run rx-admin-template:e2e-local -- --otp 20    # 三端的验证码登录，跑完把有效期恢复为 1 小时
pnpm nx run rx-admin-template:e2e-local -- --project react --project angular --project vue --project rls e2e/collaboration.spec.ts e2e/deployed-rls.spec.ts
pnpm nx run rx-admin-template:retention-check
pnpm nx run rx-admin-template:monitor-drill
pnpm nx run rx-admin-template:rollback-drill           # 发布 B，再回到 A
pnpm nx run rx-admin-template:backup-drill
pnpm nx run rx-admin-template-fullstack-e2e:e2e:guard  # 误授权演练，另起一次性栈；CI 里是同一个工作流的 guard drill
```

要把结果归档成证据时，最后执行 `collect-evidence -- --out deploy/evidence/<目录>`。它不会替你核对上面每一步都做了：

- 缺了就报错、不写任何文件的：`migration-check`、`failure-drill`、`env-check`、`retention-check`、`monitor-drill`、`rollback-drill` 与 `backup-drill` 的结果；
- 缺了不报错的：两次 `e2e-local`（验证码、三端协作与 RLS）的记录取自 `.state/acceptance.jsonl`，没有跑过时 `ac4-otp.json`、`ac5-e2e.json` 里的 `runs` 是空列表，归档之前要打开核对；
- 不收的：`verify-install`、`secrets-check`、`e2e:guard` 与协作包两项基准的结果，另行记录。协作包自己的检查（`sql-templates-parity`、`test-deno` 等）见[它的 README](../../packages/rx-collaboration/README.md#验证)。

按这个顺序重建的记录见下文[切换后从零重建的证据](#切换后从零重建的证据admin-us-290-阶段-f)。

重建之后账号与工作台都是新的：初始化只建空主干、管理员、初始主干保护与数据模式的第一个修订号，成员重新邀请。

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

文件在 [`evidence/local-preview-2026-11-29/`](evidence/local-preview-2026-11-29/)。从零建栈（没有数据卷与 `.state/`），复验 11-18 之后合入的 ADMIN-US-221～224，含新迁移 `202611290001_rx_caller_grants.sql`。发布：A `r20261129-062347-de83d51`，回滚演练里的 B `r20261129-063901-de83d51`。

| AC  | 结果                                                                                                                                                                                                                                                           |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | 干净栈上两次迁移，九项核对全部通过（两次导出逐字节相同、目录与数据不变、产品表全开 RLS、publication 里没有产品表、`realtime.messages` 两条策略、专用角色受限）；目录快照的产品函数补上了工作台库的授权快照来源 `public.rx_caller_grants()`，定义与授权逐项比对 |
| 2   | A 八步发布成功；以 A 为线上依次注入第 1～8 步失败，每一步 8 项断言全部通过：停在该步、后面跳过、补偿成功，`current` 与函数仍是 A，三端仍送出 A 的页面                                                                                                          |
| 3   | `env-check` 与 `secrets-check` 通过：产物、仓库与容器环境里零命中，三端下发的公开配置只有地址与 anon key                                                                                                                                                       |
| 4   | 三端各 1 例通过：本地收件服务收到验证码并登录，有效期 20 秒，过期的码被拒、重新请求的码可用                                                                                                                                                                    |
| 5   | A 上三端协作 e2e 60 例（含 ADMIN-US-224 的授权快照两组：连接只调授权函数、降权锁定、授权未知与离线沿用）+ RLS 矩阵 1 例，61/61                                                                                                                                 |
| 6   | 同一规模（回执 2 万 + 过期 5 千、审计 5 万、通知 1 万）：普通命令服务端 p95 6.0～9.0 ms（端到端 11.0～16.0 ms，预算 50 ms），工作台页约 10 KB（预算 50 KB）；保留期内重试返回原结果、过期按新请求裁决；归档 30308 条后 50308 条审计逐页相同                    |
| 7   | 健康检查 200；停连接池、停 Auth 分别报 503 与对应组件，恢复后 200；未处理错误回 500 `internal`，收集器与函数日志各一条，已脱敏，不含令牌、验证码、受邀邮箱与密钥原值                                                                                           |
| 8   | A 上合并 → 发布 B 并合并 → 回滚到 A：主干数据与回滚前相同、两次合并都在，回滚后在 A 上继续写入成功，三端冒烟 3/3                                                                                                                                               |

与 11-18 的差距相同，见下一节与「上线前在真实环境要做的事」。

### 上线复验（ADMIN-US-270，运行 49160050788）

文件在 [`evidence/local-preview-us270/`](evidence/local-preview-us270/)。部署验收工作流在全新的预演栈上十步全部成功（代码在 `ab5cb93ff`，运行 [49160050788](https://github.com/aiao-io/aiao/actions/runs/49160050788)），按 [D-39](../requirements/decisions.md#d-39上线复验改为在本地预演栈上验证admin-us-270) 作为 ADMIN-US-270 的验收证据。发布：A `r20261213-203429-ab5cb93`、回滚演练里的 B `r20261213-210351-ab5cb93`。

| 270 AC | 结果                                                                                                                                                                                                                                                            |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1      | `ac3-env-check.json` 的 `configuration`：JWKS 只有一把 ES256 公钥；access token 为 ES256、kid 在 JWKS 里、有效期 900 秒；HS256 令牌 401、真实令牌 409（身份通过）；`db-max-rows` 1000；SMTP 与验证码模板已配置、不自动确认                                      |
| 2      | 发布 A 之后在第 1～8 步与第 8 步切换之后各注入一次失败，九次都停在该步、补偿成功，`current` 与函数仍是 A；发布记录在 `ac2-deployments.json`                                                                                                                     |
| 3      | 两次安装的核对全部通过，产品结构导出与仓库快照逐字节相同                                                                                                                                                                                                        |
| 4      | 产物、仓库与容器环境里零命中                                                                                                                                                                                                                                    |
| 5      | 三端验证码邮件：正文是产品模板，过期被拒、新码可用，没有跳过的用例，前后发布标识相同                                                                                                                                                                            |
| 6      | 对部署地址的三端协作 e2e 与 RLS 全部通过、没有跳过，三端一致，前后发布标识相同                                                                                                                                                                                  |
| 7      | 线上限额（CPU 硬限 2000 ms、内存 256 MB）下各档都返回 200；最重的一万条记录合并 CPU 1852 ms、内存 48 MB，CPU 离硬限只剩约一成                                                                                                                                   |
| 8      | 归档前后普通命令 p95 与工作台页体积都在 217 AC#6 的预算内，归档后审计逐页可查                                                                                                                                                                                   |
| 9      | 未处理错误回 500 且脱敏，停连接池、停 Auth 时健康检查报告对应组件，恢复后正常                                                                                                                                                                                   |
| 10     | B 上线后回滚到 A，主干数据不变，回滚后继续写入成功，三端冒烟通过                                                                                                                                                                                                |
| 11     | 同一快照里整库导出 0.15 秒、导出文件约 0.7 MB；恢复到新库 0.78 秒；45 张表的行数与摘要、15 个序列的值都与备份时一致，没有恢复错误。这次库里只有验收留下的发布、工作台与账号，规模夹具在 AC#8 结束时已删除；数据量大时耗时按导出体积增长，上云之后以平台备份为准 |

### 切换后从零重建的证据（ADMIN-US-290 阶段 F）

这一次在**本地预演栈**上做，不是真实环境的部署，与真实 Supabase 的差别见第 9 节。演练由仓库自己的工作流「Admin deploy acceptance」（`.github/workflows/admin-deploy-acceptance.yml`）在 GitHub 的 runner 上、全新的预演栈里跑：代码在 `fd269aca`，运行 [51058689009](https://github.com/aiao-io/aiao/actions/runs/51058689009)，日期 2026-12-22。发布：A `r20261222-123859-fd269ac`、回滚演练里的 B `r20261222-130505-fd269ac`。工作流的制品 `admin-deploy-evidence` 归档在 [`evidence/local-preview-us290-phase-f/`](evidence/local-preview-us290-phase-f/)；制品里没有的几项另外跑，单列一行。

次序与上文[切换后从零重建](#admin-us-290-切换后从零重建)相同；当时两项基准也在这个工作流里，排在备份演练之前。

| 步骤                                 | 证据文件                                             | 结果                                                                                                                                                |
| ------------------------------------ | ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `migration-check`                    | `ac1-migration-check.json`、`ac1-product-schema.sql` | 31 项检查全部通过                                                                                                                                   |
| `deploy-local`（发布 A）             | `ac2-deployments.json`                               | 8 步全部成功，三端站点与 `/shop/` 都经健康检查                                                                                                      |
| `failure-drill`                      | `ac2-failure-drill.json`                             | 8 步逐步注入失败，共 9 次，每次都停在那一步、线上仍是上一个发布                                                                                     |
| `verify-install`                     | 制品里没有，另外跑                                   | 代码在 `c1c1b4b6`，2026-12-22，在本机的一次性 `supabase/postgres` 库上单独跑，通过；`deploy-local` 第 1 步装完也做过同一份核对                      |
| `env-check`                          | `ac3-env-check.json`                                 | 通过：产物里没有密钥，配置各项都对                                                                                                                  |
| `secrets-check`                      | 制品里没有，结果在工作流第 3 步的日志里              | 通过（仓库文件与 3 个产物目录）                                                                                                                     |
| `e2e-local -- --otp 20`              | `ac4-otp.json`                                       | 三端各 1 例，3 例全部通过，没有跳过与重试                                                                                                           |
| `e2e-local` 三端与 `rls`             | `ac5-e2e.json`                                       | 三端与 `rls` 共 55 例全部通过，没有跳过与重试，三端一致，前后发布标识相同                                                                           |
| `retention-check`                    | `ac6-retention.json`                                 | 归档前后普通命令服务端 p95 至多 18.5 毫秒（预算 50）；归档后审计逐条可查、条数不变                                                                  |
| `monitor-drill`                      | `ac7-monitor.json`                                   | 15 项检查全部通过                                                                                                                                   |
| `rollback-drill`（发布 B，再回到 A） | `ac8-rollback-drill.json`                            | 6 项断言全部成立：回到 A 之后主干数据不变、还能继续写；三端冒烟通过                                                                                 |
| `backup-drill`                       | `us270-ac11-backup-drill.json`                       | 54 张表、16 个序列恢复后与备份时一致，没有意外的恢复错误                                                                                            |
| `e2e:guard`                          | 制品里没有，另外跑（另起一次性栈）                   | 代码在 `fd269aca`，运行 [51058691820](https://github.com/aiao-io/aiao/actions/runs/51058691820)：误授权之后，只读成员与访客写不进任何只读投影，通过 |
| `sql-templates-parity`               | 制品里没有，另外跑                                   | 代码在 `aa06f780`，运行 [51063356189](https://github.com/aiao-io/aiao/actions/runs/51063356189)，通过                                               |
| `test-deno`                          | 制品里没有，另外跑（runner 上没有装 Deno，在本机跑） | 代码在 `aa06f780`，2026-12-22，Deno 与 Edge Runtime 各 15 项全部通过                                                                                |
| `benchmark-growth`、`benchmark-edge` | `us270-growth.json`、`us270-ac7-edge-resource.json`  | 都跑完；一万条改动各档 CPU 都在 1.5 秒之内，最重的一档 1042 毫秒                                                                                    |

## 9. 与真实 Supabase 云的差异

| 方面       | 本地预演                                                                                                        | 真实环境要确认的                                                                                                                                                    |
| ---------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 连接池     | PgBouncer 1.26.1 transaction 模式（同样的约束：无会话状态、不转发启动参数、无跨事务预编译语句）                 | Supavisor transaction 模式（6543）：用户名 `admin_collaboration.<ref>`、SSL 与 CA、排队上限与池大小                                                                 |
| 函数运行时 | edge-runtime v1.74.0 容器，主服务按线上限额起 worker                                                            | 托管的冷启动、CPU 计量与 worker 回收；`supabase functions deploy` 的生效时间（发布期间新旧函数并存）                                                                |
| 函数部署   | 函数链接换到新产物后重建容器                                                                                    | 部署即在线，没有预览：第 3 步之后到第 8 步之间，新函数已经对旧前端服务（迁移与命令契约须向后兼容）                                                                  |
| 邮件       | inbucket（本地收件服务，不是真实邮箱），自定义验证码模板经 HTTP 读取                                            | 真实 SMTP 服务、发件域名（SPF / DKIM）、Email Templates 填 `deploy/local/templates/*.html` 的内容、速率限制                                                         |
| 速率限制   | 为了 e2e 放宽了 GoTrue 的验证与发信速率                                                                         | 托管默认值；对 staging 跑 e2e 前评估是否要调高或减少登录次数                                                                                                        |
| 域名与 TLS | `http://127.0.0.1`，没有 TLS                                                                                    | 正式域名、证书、HSTS；`ADMIN_ALLOWED_ORIGINS`、Auth 的 Site URL / Redirect URLs；CSP                                                                                |
| 静态站点   | nginx，`current` 链接原子切换，`/collaboration-api/*` 与 `/shop-api/*` 反向代理，用户端在三端站点的 `/shop/` 下 | 托管的改写规则、请求体上限（≥ 4 MiB）与超时、预览部署与 promote、缓存策略；用户端的站点或子路径（第 10 节第 10 条）                                                 |
| 身份       | GoTrue 以 ES256 私钥签发，JWKS 经网关公开                                                                       | 控制台启用非对称签名密钥、密钥轮换（命令入口缓存公钥 10 分钟，取不到时最多沿用到 20 分钟；遇到未知 kid 至多每 30 秒重取一次 JWKS）、access token 有效期 10～15 分钟 |
| Realtime   | 自托管租户 `realtime-dev`，没有开「只允许私有频道」                                                             | 开启「只允许私有频道」（评估见第 10 节第 1 条）；`realtime.messages` 分区清理                                                                                       |
| PostgREST  | `max-rows` 1000                                                                                                 | `db-max-rows` ≥ 500                                                                                                                                                 |
| 备份       | 没有平台备份；`backup-drill` 演练同一快照里的整库导出与恢复到新库（ADMIN-US-270 AC#11）                         | 每日备份 / PITR；`202611180002` 之类不可回滚的迁移执行前先备份                                                                                                      |
| 监控       | 控制台日志 + 本地 HTTP 收集器                                                                                   | 接入真正的监控服务与告警（错误率、503 / 546、健康检查）                                                                                                             |

## 10. 上线前在真实环境要做的事

这一节是上线清单：只有托管环境才有、预演栈验证不了的事项（[D-39](../requirements/decisions.md#d-39上线复验改为在本地预演栈上验证admin-us-270)）。预演栈能验证的部分已由 ADMIN-US-270 在 CI 的部署验收里验证（第 8 节）；第一次部署到托管 Supabase 时，在托管项目上照下面逐项做。

1. 建 staging 与 production 两个 Supabase 项目，启用非对称 JWT 签名密钥，access token 有效期设为 10～15 分钟，`db-max-rows` ≥ 500，配置真实 SMTP 与验证码模板，开启 Realtime「只允许私有频道」。评估结论：按代码，产品只用私有频道，工作台的变更通知与在线成员（`packages/rx-collaboration/src/client/workspace-feed.ts`）和 Supabase 适配器的数据频道都以 `private: true` 加入，频道授权走 `realtime.messages` 的 RLS（成员能加入、非成员被拒，见 `e2e/deployed-rls.spec.ts`），开启之后只拒绝公开频道，不影响产品；预演栈的租户沿用默认，不开。
2. 把本手册的 8 步接进真实的发布流水线（CI 里执行同样的 Nx 命令，静态托管用预览部署 + promote 实现第 6～8 步），发布记录写到 CI 的制品或发布系统里。
3. 在干净的 staging 项目上按发布顺序安装两次（第一次首次安装，第二次走升级）并比对结构导出；ADMIN-US-281 之后 `public` 里有平台的表与函数，结构快照要取装了整个安装集之后的新快照。按迁移文件及其 SHA-256 核对所用基线。`8458ed322` 上的 CI 预演在干净的预演栈上按安装清单装好整个安装集（平台 SQL：`docker/sql` 的 01、02、04 与生产权限脚本，再装 36 个产品迁移，到 `202612130286`），二次执行、注入失败、升级做了一半与恢复的演练全部通过，三端站点与 `/shop/` 下的用户端都经发布前后的核对。[产品结构快照](evidence/local-preview-2026-12-13/ac1-product-schema.sql) · [迁移清单与验收摘要](evidence/local-preview-2026-12-13/ac1-migration-check.json) · [CI 发布验收](https://github.com/aiao-io/aiao/actions/runs/49111420981)。之前的基线（`6d0adf143`，30 个迁移，没有平台 SQL）留在 [`local-preview-2026-12-12/`](evidence/local-preview-2026-12-12/)。ADMIN-US-290 阶段 A 起安装集多了 `rx_team` SQL 01～07 与 `202611290001_team_grants.sql`，迁移清单按安装顺序先列 `rx_team` SQL（名称带 `rx-plugin-team/` 前缀），结构快照另含 `rx_team`：基线换成本地预演栈上 `migration-check` 的导出（[产品结构快照](evidence/local-preview-2026-12-19/ac1-product-schema.sql) · [迁移清单与验收摘要](evidence/local-preview-2026-12-19/ac1-migration-check.json)），比对命令改用这个目录；托管项目的导出同样要带 `--schema=rx_team`。ADMIN-US-290 阶段 M 起成员与邀请改存平台的 `rx_team.members` / `rx_team.invitations`（`admin_private.memberships` 成了兼容视图、`admin_private.invitations` 删掉、新表 `admin_private.member_usage`、两份新迁移 `202612190290_*`），基线换成阶段 M 的导出（[产品结构快照](evidence/local-preview-us290-phase-m/ac1-product-schema.sql) · [迁移清单与验收摘要](evidence/local-preview-us290-phase-m/ac1-migration-check.json)），比对命令改用这个目录；阶段 M 之前的库不能升级上来，要从空库重建（起点 `pre-team-members`）。ADMIN-US-290 阶段 C 起主干记录、版本、引用、变更请求、合并预览、审核与工作台的规则和数据模式都存在平台的 `rx_team`（`admin_private` 的九张存储表与 `public` 里的主干记录表不在，Admin 只留附表与新基线 `202612200290_team_storage.sql`），基线换成阶段 C 的导出（[产品结构快照](evidence/local-preview-us290-phase-c/ac1-product-schema.sql) · [迁移清单与验收摘要](evidence/local-preview-us290-phase-c/ac1-migration-check.json)），比对命令改用这个目录；阶段 C 之前的库不能升级上来，要从空库重建（起点 `pre-team-storage`）。ADMIN-US-290 阶段 E2 起客户端下载版本改读平台的 `rx_team_commit_page()`，阶段 C 为旧客户端留的主干头、主干记录两个只读视图与下发函数不再建，`rx_team_refs` 多一个拒写触发器：阶段 C 的导出里还有那三个对象；阶段 C、E1 装的库同样要从空库重建。阶段 F 从零重建预演栈之后，基线换成那一次的导出（[产品结构快照](evidence/local-preview-us290-phase-f/ac1-product-schema.sql) · [迁移清单与验收摘要](evidence/local-preview-us290-phase-f/ac1-migration-check.json)），比对命令改用这个目录。

   将 `ADMIN_OWNER_DATABASE_URL` 和 `pg_dump` 的连接参数都指向该 staging 项目，`ADMIN_INSTALL_APPLICATION` 设为商城的目录（第 3 节）。使用结构快照头部所列版本的 `pg_dump`，从仓库根执行下列比对。输出字段 `secondMatchesFirst` 和 `firstMatchesBaseline` 分别对应二次迁移与仓库基线的结构一致性。

   ```bash
   admin_migration_exports=$(mktemp -d)
   for admin_migration_round in first second; do
     pnpm -C rx-admin-template exec rx-admin-collaboration --install || exit 1
     mkdir "$admin_migration_exports/$admin_migration_round"
     pg_dump --schema-only --schema=public --schema=admin_private --schema=rx_team \
       > "$admin_migration_exports/$admin_migration_round/schemas.sql" || exit 1
     pg_dump --schema-only --table=realtime.messages \
       > "$admin_migration_exports/$admin_migration_round/realtime.sql" || exit 1
   done
   pnpm nx run rx-admin-template:migration-schema-check -- \
     rx-admin-template/deploy/evidence/local-preview-us290-phase-f \
     "$admin_migration_exports/first" "$admin_migration_exports/second"
   ```

4. 在托管项目上复跑密钥核对（预演栈上的对应项是 ADMIN-US-270 AC#4）。从发布对应的 Git 工作树根目录执行，传入同一次 staging 发布实际上传的三端静态根目录（包含 `index.html`）、各站点的 HTTPS origin，以及部署上去的两个函数目录：协作包里打好的 `supabase/functions/admin-collaboration/`（包含 `dist/collaboration.js`），商城服务打好的 `packages/shop-server/supabase/functions/admin-shop/`（包含 `dist/shop.js`）。

   ```bash
   pnpm nx run rx-admin-template:hosted-secrets-check -- \
     --angular-artifact "$ANGULAR_ARTIFACT_DIR" --angular-origin "$ANGULAR_SITE_ORIGIN" \
     --react-artifact "$REACT_ARTIFACT_DIR" --react-origin "$REACT_SITE_ORIGIN" \
     --vue-artifact "$VUE_ARTIFACT_DIR" --vue-origin "$VUE_SITE_ORIGIN" \
     --function-artifact "$FUNCTION_ARTIFACT_DIR" \
     --shop-function-artifact "$SHOP_FUNCTION_ARTIFACT_DIR"
   ```

   脚本复用 `secrets-check` 规则扫描产品根的 Git 跟踪文件、静态产物、两个函数的产物，以及安装到数据库的`rx_team` SQL 与产品迁移（函数与 SQL 里可以出现服务端变量名，不能有密钥的值），并匿名请求三端的 `/collaboration-api/config`。在可信发布环境中运行，脚本也会比对环境已注入的数据库连接串、口令及 service role key 的原值。`exactSecretValuesChecked` 是核对过的原值数量。成功时命中数均为 `0`，三个 `configIssue` 均为 `null`。本地预演可用回环地址复跑。

   在该 staging 项目的 Edge Functions 密钥管理页按名称核对 `ADMIN_DATABASE_URL` 等部署配置。对照第 2 节，确认静态托管的构建和运行环境均未配置服务端密钥。将脚本结果和密钥清单核对结果与该 staging 发布 ID 一起归档。

5. 用真实邮箱复验验证码登录（预演栈上的对应项是 ADMIN-US-270 AC#5，发件域名只能在这里核对）。核对发件域名的 SPF 与 DKIM，收到验证码后登录。另取一码，待它自然过期后确认登录被拒，再请求新码验证可以登录。
6. 对托管 staging 的部署地址跑三端协作 e2e 与 RLS（预演栈上的对应项是 ADMIN-US-270 AC#6），使用 staging 的 CI 环境。将[验收脚本一览](#8-验收脚本一览)的 `ADMIN_E2E_*` 变量设为该 staging 项目的测试配置。三端站点须使用 HTTPS，函数地址由 `ADMIN_E2E_SUPABASE_URL` 派生。将同一次发布实际上传的产物按 `react/`、`angular/`、`vue/` 放到 `ADMIN_STAGING_ARTIFACTS` 下。

   ```bash
   pnpm nx run rx-admin-template:e2e-hosted -- \
     --release "$ADMIN_RELEASE" --artifacts "$ADMIN_STAGING_ARTIFACTS" \
     --out "$RUNNER_TEMP/admin-hosted-e2e.json"
   ```

   脚本在运行前后核对三端在线首页、公开配置中的 Supabase 项目及健康检查中的发布 ID。证据 JSON 记录发布 ID、首页摘要和每个项目的结果。三端同一组用例和 RLS 均通过时才算通过。`@local-fixture` 标记的预演数据或专用前端用例继续在本机隔离栈运行。归档该 JSON 到这次发布的 CI 制品，再按 `benchmark-edge` 的规模复测托管函数的冷启动和 CPU 计量（只在托管环境核对；按线上限额的本地资源基准是 ADMIN-US-270 AC#7）。

7. 在获准的专用 staging 项目上复验规模预算与 pg_cron 定时归档（预演栈上的对应项是 ADMIN-US-270 AC#8，定时作业只在这里核对）。运行前完成产品迁移、部署函数并启用 `pg_cron` 的运行日志。归档作业作用于数据库里的全部工作台。复验开始前，项目的工作台列表须为空，运行期间只保留本次夹具。

   在发布环境中设定 `RETENTION_STAGING_DATABASE_URL`（同项目的迁移所有者连接）、`RETENTION_STAGING_PUBLIC_KEY`、`RETENTION_STAGING_ACCESS_TOKEN`（已验证邮箱的测试账号，令牌有效期覆盖全程）及 `RETENTION_STAGING_RELEASE`（函数健康检查报告的发布 ID）。

   ```bash
   pnpm nx run rx-admin-template:retention-check -- --staging "$RETENTION_STAGING_PROJECT_REF"
   ```

   脚本提示「基线已记录」后，在该专用项目里由迁移所有者启用每分钟执行的验收作业。

   ```sql
   SELECT cron.schedule('admin-audit-archive', '* * * * *',
     $$SELECT admin_private.archive_audit(interval '90 days', 20000, 5000)$$);
   ```

   核对预算、归档运行记录和完整分页，归档 `deploy/local/.state/acceptance/staging/` 生成的本次夹具 JSON。完成后在该项目停用验收作业，并按第 7 节配置正式频率。脚本保留夹具供复核。

8. 接入真正的错误监控（`ADMIN_ERROR_REPORT_URL` 或日志平台），人为触发一次未处理错误核对脱敏；健康检查接入告警。
9. 在 staging 上实际演练一次「发布新版 → 回滚」，并确认平台的每日备份与按时间点恢复（预演栈上的回滚与整库备份恢复是 ADMIN-US-270 AC#10、AC#11）。
10. 上线用户端（ADMIN-US-283、285、286）。两种部署选一种：
    - **单独一个源**（例如 `shop.example.com`）：按默认的 base href 构建（`nx run rx-admin-template-storefront:build:production`，不加 `--baseHref`）。这个源上同样要配 `/collaboration-api/* <函数地址>/:splat 200` 改写：用户端的 `configPath` 是同源的绝对路径 `/collaboration-api/config`，没有改写就读不到公开配置；公开目录的 `catalogPath` 是 `/shop-api/catalog`，同样要配 `/shop-api/* <商城函数地址>/:splat 200`，没有它，访客读不到商品。不要让浏览器跨源直连函数：带 `Origin` 的请求不在 `ADMIN_ALLOWED_ORIGINS` 里时，函数一律拒绝。
    - **管理端站点的子路径**（与本地预演相同）：`--baseHref=/shop/` 构建，产物放到站点的 `/shop/` 下。`/shop/` 下没有对应文件的地址回 `/shop/index.html`，不能落到管理端的 `/index.html` 回退；子路径不能与工作台的路由同名。公开配置用管理端站点已有的 `/collaboration-api/*` 改写；公开目录要在管理端站点上另加 `/shop-api/* <商城函数地址>/:splat 200`，没有它，`/shop-api/catalog/manifest` 会落到管理端的首页，答 200 却是 HTML，访客读不到商品。

    **线上已有旧版用户端时，协作函数最后换。** 旧版用户端从协作函数读公开目录（`/collaboration-api/catalog`），现在的协作函数没有这两个接口，没带令牌的请求一律答 401。按这个次序：
    1. 部署 `admin-shop` 函数，带 `--no-verify-jwt`；
    2. 给站点加 `/shop-api/*` 改写，确认 `/shop-api/catalog/manifest` 读得到；
    3. 发布新的用户端；
    4. 等旧页面换完：网关或函数的访问日志里不再有 `/catalog/manifest` 发到协作函数。开着的旧页面不会自己换成新版，要用户重新打开或刷新；标签页在前台时每分钟问一次；
    5. 部署现在的 `admin-collaboration` 函数；
    6. 确认它真的换上了：不带令牌请求 `<函数地址>/catalog/manifest`，答 401、内容里是 `"error":"unauthenticated"`，才是现在的版本。答 200 是旧版本还在，回到第 5 步；答别的都不算确认，先查清。要直接问函数地址：经站点的改写去问，代理可能把旧的 200 再留 30 秒。

    第 6 步不能用健康检查代替：第 3 节第 3 步一设好 `ADMIN_RELEASE`，没换的旧函数也报新的发布 ID。第 6 步通过之前，第 3 节第 7 步和本节第 6 条的 `e2e-hosted` 就算通过，也不说明协作函数已经换版。

    第 3 步提前，访客读不到商品。第 5 步提前，还开着的旧页面读不到新的目录：
    - 打开过的设备：已有的商品照常显示，但停在上一次读到的内容，页面写「暂时连不上，会自动重试」。登录的用户照常改购物车、下单与看订单；售价已经变了的商品，下单会被服务端拒绝，写明价格已变。
    - 没打开过的设备：看不到商品，写的是「首次打开需要联网」，尽管它连着网。
    - 离线外壳缓存着旧页面的设备：联网打开拿到新页面，没有影响；断网时打开的是旧页面，网络恢复之后和上面一样，刷新一次就换成新的。

    遇到时有两个办法：新用户端已经发布的，让用户刷新；还没发布的，把协作函数退回还带这两个接口的那一版，旧页面下一次读目录时自己恢复，不用刷新。这次删除不带迁移，只退函数就行。

    `deploy-local` 把两个函数一起放在第 3 步换、页面在第 8 步才换，没有给旧页面留时间。从还没有 `admin-shop` 的发布升级时，先发布一次两边都带目录接口的版本（`a83d3fa1`），旧页面换完之后再发布现在的版本。

    要退回旧版用户端，协作函数也得是还带这两个目录接口的版本，按第 4 节一起回到目标发布；`admin-shop` 与改写可以留着。

    两种都要核对离线外壳：`storefront-sw.js` 按 JavaScript 下发，不能被改写成 HTML 回退；它的 scope 是用户端所在的目录（单独一个源时是 `/`，子路径时是 `/shop/`），缓存前缀与管理端不同。子路径部署时管理端外壳的 Service Worker（scope `/`）也在同一个源上：它只拦截、缓存管理端产物位置上的资源与工作台的路由，`/shop/` 下的资源与页面一律不碰；用户端的 Service Worker 注册之后，`/shop/` 下的页面归 scope 更长的用户端。首页与 `storefront-sw.js` 不设长期缓存（本地预演是 `Cache-Control: no-cache`）。用户端用邮箱验证码登录，不经跳转，Auth 的 Site URL / Redirect URLs 不用为它加地址。上传前用产物规则扫一遍用户端产物（第 4 条的 `hosted-secrets-check` 只管三端）：从仓库根执行 `node rx-admin-template/scripts/check-secrets.mjs --artifact <用户端产物目录>`。上线后对线上地址按第 3 节第 7 步的用户端核对做一遍：首页、base href、子路径的回退、脚本、Service Worker、公开配置，以及公开目录的清单 `/shop-api/catalog/manifest`：内容是 JSON，有远端身份 `backendId` 与 `versions`，响应头 `Cache-Control` 带 `s-maxage`。
