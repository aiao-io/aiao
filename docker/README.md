# Supabase 本地测试环境

这里提供的是 `@aiao/rx-adapter-supabase` 的本地测试环境，不是通用生产部署模板。目标很明确：在本机拉起一套可控的 Supabase 依赖，跑适配器测试、联调 RPC 和 Realtime 链路。

## 快速开始

### 前置要求

- Docker Desktop 已安装并运行
- 建议至少分配 4GB 内存

### 初始化环境变量

```bash
cd docker
cp .env.example .env
```

如果 `docker/.env` 已经存在，可以直接复用，不需要重复复制。

> [!IMPORTANT]
> 2026-12-24 之前复制的 `docker/.env`，里面的 `ANON_KEY` 和 `SERVICE_ROLE_KEY` 到 2027-01-09 过期。用现在的 `.env.example` 换掉这两行，再运行一次 `./start.sh` 重建容器即可（只 `restart` 不会读新值）；`JWT_SECRET` 没有变，数据库不用重新初始化。自己用 `generate-keys.sh` 生成过密钥的不受影响。

> [!WARNING]
> `.env.example` 里的 `JWT_SECRET`、`ANON_KEY`、`SERVICE_ROLE_KEY`、`POSTGRES_PASSWORD`、`DASHBOARD_PASSWORD` 等是 Supabase 官方模板的公开默认值，谁都查得到（`SERVICE_ROLE_KEY` 能绕过行级安全读写全部数据）。这套值只用于本机测试：不要用在别人能访问到的机器或部署环境上；compose 发布 `8000` / `5432` / `6543` 等端口时没有限定网卡，默认监听本机所有网卡，也别在不可信的网络里跑。
>
> 需要换成自己的密钥时，在 `docker/` 目录运行 `sh utils/generate-keys.sh`（需要 `openssl`）：它随机生成这些密钥与密码并打印出来，回答 `y` 或加 `--update-env` 就写回当前目录的 `.env`（旧文件备份为 `.env.old`）。要赶在第一次 `./start.sh` 之前换：数据库角色密码和 `JWT_SECRET` 只在数据库首次初始化时写进 `volumes/db/data`，启动过之后再换不会同步到已有的库，得先清空该目录重新初始化（本地测试数据会丢）。

### 启动环境

```bash
./start.sh
```

`start.sh` 会做四件事：

- 拉取镜像
- 启动容器
- 等待数据库和 API 网关可用
- 自动执行 `init-db.sh` 初始化测试表与函数

### 运行适配器测试

```bash
cd ..
pnpm nx test rx-adapter-supabase
```

## 常用命令

```bash
# 启动
./start.sh

# 停止容器
./stop.sh

# 重置 public schema 中的测试对象后重新初始化
./reset.sh

# 仅执行数据库初始化脚本
./init-db.sh

# 查看全部日志
docker compose logs -f

# 查看指定服务日志
docker compose logs -f db
docker compose logs -f api-gw

# 查看服务状态
docker compose ps

# 额外拉起 Studio
docker compose -f docker-compose.yml -f ./dev/docker-compose.dev.yml up -d
```

> [!IMPORTANT]
> `reset.sh` 当前会清空 `public` schema 下的测试表和用户定义函数，然后重新执行 `init-db.sh`。它不会删除 Docker volume，也不会重建整个容器环境。

## 连接信息

默认端口来自 `docker/.env`：

- API Gateway: `http://localhost:8000`
- PostgreSQL: `localhost:5432`
- Supavisor: `localhost:6543`
- Studio: `http://localhost:3000`（需要额外用 dev compose 启动）

实际的 `ANON_KEY`、`SERVICE_ROLE_KEY`、数据库密码请直接以 `docker/.env` 为准，`start.sh` 启动完成后也会打印当前值。

## 初始化内容

`init-db.sh` 按顺序加载以下 SQL：

```text
sql/
├── 00-realtime-schema.sql
├── 01-rx-system-tables.sql
├── 02-rx-sync-functions.sql
├── 03-business-tables.sql
├── 04-rx-utils-functions.sql
└── production/
    └── rx-change-grants.sql
```

其中 `03-business-tables.sql` 会创建适配器测试需要的业务表，例如 `Todo`、`TypeDemo`、`User`、`Order`、`OrderItem`、`Category`、`MenuLarge` 等。

`production/rx-change-grants.sql` 是生产权限脚本：客户端不能直写变更日志 `rx_change`，anon 退出日志同步协议，分支只经登记函数写入，实时通知频道只对 authenticated 开放。它必须最后加载：01 / 03 里的 `GRANT ALL ON ALL TABLES IN SCHEMA public` 会把权限放宽回去。开发库因此与生产同口径，适配器测试以 authenticated 身份运行，对 `rx_change` 的预置与清理走 `service_role`。生产部署的用法见 [Supabase 适配器文档](../website/docs/adapters/supabase.md#日志同步只对已登录身份开放)。

01 / 03 的整库授权只用于开发与测试库，会连同 public 下的业务表一起放宽，生产权限脚本只收回 AiaoRX 自己的对象。已有业务表的生产库升级时不重跑 01，改用 `production/rx-sync-access-upgrade.sql` 这类增量脚本，与 02、04、日志重做脚本、生产权限脚本在同一个事务里执行，命令在下面。`init-db.sh` 不加载增量脚本。

已有的库升级到 0.1.0，在仓库根执行这一条命令，连接串用直连或会话模式的。先后次序、补齐脚本怎么生成、停下来怎么处理，见[升级 Supabase 服务端到 0.1.0](../website/docs/migration/supabase-server-change-log.md)。其中 `production/rx-change-log-rebuild.sql` 照业务表把旧日志重做一次：排在 02、04、自己的覆盖脚本与补齐脚本之后，生产权限脚本之前。做过一次的库再跑，它跟业务表核对一遍，对得上就什么都不变；误跑过旧的 02，或者自己动过表的，再重做一次。新库不用跑。

```bash
psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 --single-transaction -c "SET statement_timeout = 0" \
  -f docker/sql/production/rx-sync-access-upgrade.sql \
  -f docker/sql/02-rx-sync-functions.sql \
  -f docker/sql/04-rx-utils-functions.sql \
  -f path/to/your-overrides.sql \
  -f path/to/entity-tables.sql \
  -f docker/sql/production/rx-change-log-rebuild.sql \
  -f docker/sql/production/rx-change-grants.sql
```

- 0.0.29 及更早的库，最前面加上 `production/rx-rename-upgrade.sql`。
- `your-overrides.sql` 是自己覆盖过的扩展点（`rx_caller_buckets` 等），没有就去掉这一行。
- `entity-tables.sql` 由 `@aiao/supabase-sql` 的 `entityTablesSql()` 照应用的实体生成，缺的列和没登记的表一次补齐。
- 有要人看过才能继续的，脚本列全再报错，这时什么都没改。看过没问题，在第一个 `-f` 前面加上 `-c "SET rx.change_log_confirmed = 'on'"` 再跑一遍。
- 从开始到提交，`public` 里的表读和写都等着，在 Supabase 上登录和上传文件也等着，挑人少的时候跑。一直有人占着表，等满一分钟就停下来，什么都没改：结束那个会话再跑一遍。
- 要退回旧版：同一个事务里依次执行旧版的 02、04、自己的覆盖、`production/rx-change-log-downgrade.sql`、旧版的生产权限脚本。业务数据不动，之后可以再升级。

### 0.0.30 的改名：新旧文件名对照

0.0.30 把参考 SQL 里的对象从旧名 `rxdb_*` 改成了 `rx_*`（表、函数、触发器、策略、事务级设置与 Realtime 频道），文件名随之改了。按 v0.0.29 及更早版本写的部署脚本与 runbook 要改用新文件名；已部署的库把改名升级脚本放在上面那条升级命令的最前面，见[改名迁移说明](../website/docs/migration/persisted-identifiers.md)。

| v0.0.29 及更早                                   | 现在                                                                                                                                                             |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sql/01-rxdb-system-tables.sql`（旧名）          | `sql/01-rx-system-tables.sql`                                                                                                                                    |
| `sql/02-rxdb-sync-functions.sql`（旧名）         | `sql/02-rx-sync-functions.sql`                                                                                                                                   |
| `sql/04-rxdb-utils-functions.sql`（旧名）        | `sql/04-rx-utils-functions.sql`                                                                                                                                  |
| `sql/production/rxdb-change-grants.sql`（旧名）  | `sql/production/rx-change-grants.sql`                                                                                                                            |
| `sql/production/rxdb-sync-access-upgrade.sql`（旧名，0.0.29 新增）   | `sql/production/rx-sync-access-upgrade.sql`                                                                                                     |
| `sql/production/rxdb-identity-grants-only.sql`（旧名，0.0.29 新增） | `sql/production/rx-identity-grants-only.sql`                                                                                                     |
| —（0.0.30 新增）                                 | `sql/production/rx-rename-upgrade.sql`：把已部署库里的旧名对象原地改名，放在上面那条升级命令的最前面，同一个事务；`init-db.sh` 不加载 |

`00-realtime-schema.sql` 与 `03-business-tables.sql` 的文件名没变。

## 服务结构

```text
Envoy / api-gw (8000)
├── Auth
├── REST
├── Realtime
├── Storage
└── PostgreSQL (5432)
    └── Supavisor (6543)
```

> 上游默认网关已从 Kong 切换为 Envoy（`api-gw` 服务）。Kong 作为网络别名仍然可用，
> 也可以通过 `docker compose -f docker-compose.yml -f docker-compose.kong.yml up -d` 显式启用。

## 故障排除

### Docker 没启动

如果看到 `Cannot connect to the Docker daemon`，先启动 Docker Desktop。

### 端口冲突

直接改 `docker/.env`，常见变量如下：

```bash
API_GW_HTTP_PORT=8001
POSTGRES_PORT=5433
POOLER_PROXY_PORT_TRANSACTION=6544
```

> `start.sh` 兼容旧变量：如果没设 `API_GW_HTTP_PORT`，会自动回退到 `KONG_HTTP_PORT`。

### 数据库没起来

```bash
docker compose ps
docker compose logs db
docker compose exec db pg_isready -U postgres -h localhost
```

### 需要彻底重来

只重建测试表与函数：在环境运行时执行 `./reset.sh`。它要求容器正在运行，会删掉测试用的 schema / 函数，再执行一遍 `init-db.sh`。

连数据库本身也要从头初始化（例如换过 `docker/.env` 里的密钥）：

```bash
./stop.sh
rm -rf volumes/db/data
./start.sh
```

库数据在绑定挂载的 `volumes/db/data` 里，`docker compose down -v` 只删命名 volume，删不掉它。本地测试数据会随之丢失。

## 本地开发：隔离栈 + Studio

`pnpm nx dev dev-rx-supabase` 复用 `rx-adapter-supabase:test-env` 起的隔离 CI 栈（RV-036），再叠加 `docker-compose.ci-studio.yml` 里的 Studio，详见 [dev-rx-supabase](../apps/dev-rx-supabase/README.md#一键本地开发)。

对这套栈执行 compose 子命令一律经 `supabase-ci-compose.sh`，它按 checkout 派生项目名与容器名，并把 test-env 落盘的 Kong 端口交给 Studio：

```bash
docker/supabase-ci-compose.sh ps
docker/supabase-ci-compose.sh exec db psql -U postgres
docker/supabase-ci-compose.sh logs -f --tail 50
```

直接跑 `docker compose -f docker-compose.ci.yml ...` 会按默认值（`supabase-db` / 54331）解析出另一套项目，操作不到这套栈。`test-env-down` 的 `--remove-orphans` 会把 Studio 一并清掉。

## 目录说明

```text
docker/
├── .env
├── .env.example
├── docker-compose.yml
├── docker-compose.caddy.yml
├── docker-compose.ci.yml          # CI 精简版（仅测试必需服务）
├── docker-compose.ci-studio.yml   # 开发：叠加在隔离 CI 栈上的 Studio（CI 不加载）
├── docker-compose.envoy.yml       # Envoy API 网关覆盖
├── docker-compose.kong.yml        # Kong API 网关覆盖
├── docker-compose.logs.yml        # 日志/分析服务
├── docker-compose.nginx.yml
├── docker-compose.pg15.yml        # Postgres 15 兼容覆盖
├── docker-compose.pg17.yml        # Postgres 17 覆盖
├── docker-compose.rustfs.yml
├── docker-compose.s3.yml
├── run.sh                         # 上游入口脚本
├── setup.sh                       # 上游一键部署
├── update.sh                      # 上游升级脚本
├── versions.md                    # 上游镜像版本清单
├── upgrades.json                  # 上游升级路径配置
├── start.sh                       # AiaoRX 测试环境启动
├── stop.sh
├── reset.sh
├── init-db.sh
├── supabase-ci-compose.sh              # 开发：对本 checkout 的隔离栈（含 Studio）执行任意 compose 子命令
├── supabase-ci-down.sh                 # CI：清理本 checkout 专属隔离环境（RV-036）
├── supabase-ci-identity.sh             # CI：按 checkout 路径派生确定性隔离标识（RV-036）
├── supabase-ci-isolation-regression.sh # CI：RV-036 隔离回归，两个 checkout 并行互不干扰
├── supabase-ci-up.sh                   # CI：起本 checkout 专属的隔离测试环境（RV-036）
├── supabase-ci-url.sh                  # CI：打印隔离环境的 REST/Kong 入口 URL
├── dev/
│   ├── docker-compose.dev.yml
│   └── data.sql
├── ci/                            # CI 专用配置
│   ├── kong.yml
│   └── roles.sql
├── sql/
│   ├── 00-realtime-schema.sql
│   ├── 01-rx-system-tables.sql
│   ├── 02-rx-sync-functions.sql
│   ├── 03-business-tables.sql
│   ├── 04-rx-utils-functions.sql
│   └── production/
│       ├── rx-change-grants.sql        # 生产权限，init-db.sh 最后加载
│       ├── rx-change-log-downgrade.sql # 退回旧版时用，init-db.sh 不加载
│       ├── rx-change-log-rebuild.sql   # 升级旧库时照业务表重做变更日志，init-db.sh 不加载
│       ├── rx-rename-upgrade.sql       # 已部署库从 rxdb_* 旧名原地改名（0.0.30），init-db.sh 不加载
│       └── rx-sync-access-upgrade.sql  # 已有的库每次升级都要跑的增量脚本，init-db.sh 不加载
├── tests/                         # 环境测试脚本
├── utils/                         # 密钥/升级工具脚本
│   ├── add-new-auth-keys.sh
│   ├── db-passwd.sh
│   ├── generate-keys.sh
│   ├── reassign-owner.sh
│   ├── rotate-new-api-keys.sh
│   └── upgrade-pg17.sh
└── volumes/
    ├── api/
    │   ├── envoy/                 # Envoy 网关配置
    │   ├── kong.yml
    │   └── kong-entrypoint.sh
    ├── db/                        # 数据库初始化 SQL
    ├── functions/                 # Edge Functions
    ├── logs/                      # 日志配置
    ├── pooler/                    # 连接池配置
    ├── proxy/                     # Caddy/Nginx 反向代理
    ├── snippets/                  # Studio SQL 片段
    └── storage/                   # 本地文件存储
```

## 与远程 Supabase 对比

| 特性       | 本地           | 远程               |
| ---------- | -------------- | ------------------ |
| 速度       | 快（<10ms）    | 慢（100-500ms）    |
| 费用       | 免费           | 可能产生费用       |
| 数据隔离   | ✅ 完全隔离    | ❌ 共享环境        |
| 需要网络   | ❌ 不需要      | ✅ 需要            |
| 设置复杂度 | 中等           | 简单               |
| 完整功能   | ✅ 全部        | ✅ 全部            |

## 参考

- [Supabase Self-Hosting 文档](https://supabase.com/docs/guides/self-hosting)
- [Supabase Docker 官方仓库](https://github.com/supabase/supabase/tree/master/docker)
- [rx-adapter-supabase 包](../packages/rx-adapter-supabase/)
