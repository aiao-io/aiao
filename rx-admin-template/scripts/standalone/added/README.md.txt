# AiaoRX Admin Template

基于 [AiaoRX](https://github.com/aiao-io/aiao) 的后台管理模板。React、Angular、Vue 三个应用提供相同的功能，另有一个 Angular 用户端。数据先存在本机，在分支上修改，推送之后经审核合并进共享工作台的主干。

| 产品组成       | Nx 项目                                                     |
| -------------- | ----------------------------------------------------------- |
| React 应用     | [`rx-admin-template-react`](apps/react/README.md)           |
| Angular 应用   | [`rx-admin-template-angular`](apps/angular/README.md)       |
| Vue 应用       | [`rx-admin-template-vue`](apps/vue/README.md)               |
| 用户端         | [`rx-admin-template-storefront`](apps/storefront/README.md) |
| 三端浏览器验收 | `rx-admin-template-fullstack-e2e`                           |
| 订单（业务包） | `rx-admin-template-orders`（`packages/orders/`）            |
| 商城服务       | `rx-admin-template-shop-server`（`packages/shop-server/`）  |
| 产品根         | `rx-admin-template`：需求门禁、本地开发环境、部署脚本       |

## 目录

```text
├── AGENTS.md              # 开发规则
├── project.json           # 产品根的 Nx 项目
├── requirements/          # 产品需求，统一 ADMIN-* 编号
├── deploy/                # 部署手册、本地预演栈、发布与回滚脚本
├── schema/                # 工作台的数据模式清单与指纹表
├── scripts/               # 需求校验、密钥扫描、本地开发环境
├── vendor/                # 以文件安装的协作包
├── packages/
│   ├── orders/            # 订单页与订单库：三端共用，经协作包的公开接口登记进工作台
│   └── shop-server/       # 商城的服务端：公开目录的服务（Node 与 Edge Function 两个入口），shop/ 里的迁移、安装基线与夹具，连同它们的集成用例
└── apps/
    ├── angular/
    ├── react/
    ├── vue/
    ├── storefront/        # 用户端：Angular 一个页面（公开商品、购物车、我的订单），不是管理端的第四个实现
    └── fullstack-e2e/     # 三端全栈用例：Nx 入口、用例（e2e/）与支撑层的单测（tests/）
```

AiaoRX 的包（`@aiao/rx`、`@aiao/rx-admin` 等）从 npm 安装。三端共用的协作功能在 [`@aiao/rx-collaboration`](../packages/rx-collaboration/README.md)，它不发布到 npm，以 tgz 放在 `vendor/`，来源与更换步骤见 [vendor/README.md](vendor/README.md)。这些包的源码都在 [aiao 仓库](https://github.com/aiao-io/aiao)。协作包自带它的迁移、安装基线与边缘函数；商城（商品目录、订单与购物车）的迁移、基线与用例在 [`packages/shop-server/`](packages/shop-server/shop/)，安装时要显式给出。

## 准备

需要 Node.js 26 以上（`.nvmrc`）与 pnpm（版本见 `package.json` 的 `packageManager`）。本地开发环境、集成用例与浏览器用例还要有已启动的 Docker。

```bash
git clone https://github.com/aiao-io/aiao-admin-template.git
cd aiao-admin-template
nvm use                                  # 没有装 nvm 时，自己准备好 Node.js 26
pnpm install
pnpm exec playwright install chromium    # 只有浏览器用例要用
```

## 本地整套开发环境

在仓库根目录执行，需要已启动的 Docker：

```bash
pnpm nx dev rx-admin-template
```

一条命令依次完成：检查固定端口 → 起本地 Supabase 栈（与[发布预演](deploy/README.md)共用，含 Studio 与本地收件服务）→ 按安装清单安装（平台的日志 SQL 在前、产品迁移在后，装完安装集核对）、设协作专用角色口令、按稳定键初始化一个工作台（主干保护为需要审核）并预置测试账号 → 起协作命令服务、商城服务、三端与用户端的开发服务器 → 全部就绪后自动打开[开发导航](http://127.0.0.1:4209/)。每一步都幂等，再次启动保留已有数据。

开发导航集中展示各服务的入口与运行状态、测试账号与每个账号收到的最新验证码、数据库连接信息、常用命令与文档入口，只监听 `127.0.0.1`，不进入任何构建产物。登录是邮箱验证码，没有密码；验证码邮件发到本地收件服务，不会发出真实邮件：

| 测试账号 | 邮箱                            | 权限                                                             |
| -------- | ------------------------------- | ---------------------------------------------------------------- |
| 管理员   | `owner@admin-template.local`    | 全部（成员、邀请与主干保护；合并变更请求）                       |
| 合并者   | `merger@admin-template.local`   | `read`、`edit`、`comment`、`review`、`merge`（审核并合并到主干） |
| 编辑者   | `editor@admin-template.local`   | `read`、`edit`、`comment`（在分支上修改并推送、送审）            |
| 审核者   | `reviewer@admin-template.local` | `read`、`comment`、`review`（批准）                              |
| 只读成员 | `viewer@admin-template.local`   | `read`                                                           |

| 服务                   | 地址                                                                      |
| ---------------------- | ------------------------------------------------------------------------- |
| React / Angular / Vue  | <http://127.0.0.1:4206>、<http://127.0.0.1:4207>、<http://127.0.0.1:4208> |
| 开发导航               | <http://127.0.0.1:4209/>                                                  |
| 用户端                 | <http://127.0.0.1:4210>                                                   |
| 协作命令服务（Node）   | <http://127.0.0.1:8088/health>                                            |
| 商城服务（Node）       | <http://127.0.0.1:8089/catalog/manifest>                                  |
| Supabase 网关          | <http://127.0.0.1:4500>                                                   |
| Supabase Studio        | <http://127.0.0.1:4503>                                                   |
| 本地收件服务           | <http://127.0.0.1:4502>                                                   |
| PostgreSQL / PgBouncer | `127.0.0.1:4501` / `127.0.0.1:4504`                                       |

在开发导航点击「重置数据」并确认，会清空本地数据库、认证账号和测试邮件。导航会按安装清单重新安装，初始化默认工作台和测试账号。安装步骤提示要从零重建时，也可以先停掉它，运行 `pnpm nx run rx-admin-template:local-down -- --volumes`，再 `pnpm nx dev rx-admin-template`。完成后请重新登录工作台。

端口固定，被占用时直接报错、不换号，登记在 [scripts/dev/services.mjs](scripts/dev/services.mjs)，测试账号定义在 [scripts/dev/accounts.mjs](scripts/dev/accounts.mjs)。Ctrl-C 停止三端、用户端、协作命令服务、商城服务与开发导航，Docker 容器继续运行并保留数据；停栈用 `pnpm nx run rx-admin-template:local-down`，加 `-- --volumes` 连数据一起清空。`AIAO_DEV_OPEN=false` 不自动打开浏览器，`--tui=false` 输出普通日志。换了协作包或改了商城服务（`packages/shop-server/src`）要重启。

## 启动与验证

全站都要先登录（见 [D-10](requirements/decisions.md#d-10全站登录与全局会话)）：未登录访问任何页面都进入全局登录页 `/login`，登录需要协作命令入口与 Supabase Auth，所以日常开发用上面的 `pnpm nx dev rx-admin-template`。只起前端时页面能打开，但登录页会提示认证服务不可用；端口、存储标识和框架配置见各应用 README：

```bash
pnpm nx serve rx-admin-template-react
pnpm nx serve rx-admin-template-angular
pnpm nx serve rx-admin-template-vue
```

检查与测试都用 Nx 运行：

| 命令                                                    | 内容                                           | 另外要准备       |
| ------------------------------------------------------- | ---------------------------------------------- | ---------------- |
| `pnpm nx run-many -t lint typecheck test build`         | 全部项目的 ESLint、类型检查、单测与构建        | 无               |
| `pnpm nx test rx-admin-template-orders --watch`         | 边改边跑一个项目的单测，换成别的项目名也一样   | 无               |
| `pnpm nx run-many -t test-integration --parallel=1`     | 订单包与商城服务在真 PostgreSQL 上的集成用例   | Docker           |
| `pnpm nx run rx-admin-template-fullstack-e2e:e2e`       | 三端与用户端的全部浏览器用例，并比对三端的结果 | Docker、Chromium |
| `pnpm nx run rx-admin-template-fullstack-e2e:e2e:react` | 只跑 React 一端的浏览器用例                    | Docker、Chromium |

浏览器用例自己起一套一次性的 Supabase 栈，不用先起本地开发环境。部署、回滚与上线前的检查见[部署手册](deploy/README.md)。

产品需求门禁（产品根、管理端三端与用户端的 `test` 已经带上它们）：

```bash
pnpm nx run rx-admin-template:requirements-check
pnpm nx run rx-admin-template:requirements-test
```

## 用户端

[用户端](apps/storefront/README.md)（ADMIN-US-283、ADMIN-US-285、ADMIN-US-286）是产品的另一个应用：Angular 一个页面，有商品、购物车与我的订单三个区。访客不用登录就能看公开商品，普通用户用邮箱验证码登录之后有自己的购物车与订单；数据自动进出本机，页面没有推送、拉取、刷新入口，离线也能看、能改购物车、能结算。管理端三端不为它改动，仍然全站先登录。`pnpm nx dev rx-admin-template` 一并起它的开发服务器（4210，4209 是开发导航）；单独起用 `pnpm nx serve rx-admin-template-storefront`。

## 接入一组新业务

资产样例（分类 → 资产 → 维护记录，命名空间 `assets`）之外的业务按下面这条路径接入，三端各改一份、内容相同。第二组业务 planning 夹具（项目 → 里程碑，命名空间 `planning`，[ADMIN-US-101](requirements/stories/domain/ADMIN-US-101-replace-sample-domain.md)）就是照这条路径接的，可以对照着看：

1. **实体**：在 `apps/<端>/src/app/entities/` 新建实体文件（如 `planning-entities.ts`），用新的命名空间，声明关联、默认显示名与可搜索字段（`searchable: true`，搜索页与命令面板只检索它们）。被引用的实体用 `name`（或 `displayName`）作显示字段：关联下拉与关联字段按它显示记录，没有时显示记录 id。
2. **注册**：并进 `entities/workbench-entities.ts` 的 `ENTITIES`。注册清单就是工作台实体的唯一声明：注册即进工作台，没有「仅本机」的实体；导航、实体页、工作台侧栏、工作台副本、数据模式清单、搜索与命令面板都从它与实体元数据派生，不另建配置表。工作台的版本本轮只承载得了文本、枚举、UUID、数字、整数、布尔与日期字段：注册的实体含 JSON、数组、键值、大整数或二进制字段、含加密字段，或单值关联指向不在注册清单里的实体时，应用启动即报配置错误并写明实体、字段与原因（`validateWorkbenchDeclarations()`，建任何库之前），这类实体本轮不能注册（[ADMIN-US-246](requirements/stories/collaboration/ADMIN-US-246-entity-space-declaration-schema-rollout.md)）。
3. **可见**：命名空间加进 `apps/<端>/app.config.json` 的 `visibleNamespaces`，导航与实体路由才认它（`entity-registry.ts`）。
4. **显示名**：`i18n/domain-messages.ts` 的 `domainModelZhMessages` / `domainModelEnMessages` 补实体、属性与关系（`entity.<命名空间>.<实体>.displayName`、`.property.<字段>`、`.relation.<关系>`）；`entity-labels.spec.ts` 核对每个可见实体的中英文都齐。
5. **图标**：`shell/workbench-menu.*` 的 `ENTITY_ICONS` 按实体名补图标（React `lucide-react`、Angular `@lucide/angular` 的 `Lucide*`、Vue `@lucide/vue`），没补的用通用盒子图标。
6. **概览**：工作台的概览 `/dashboard`（协作包的 `client/workbench-dashboard.ts`）按（命名空间, 实体名）从工作台副本注册的实体查类计数，统计卡随注册清单与 `visibleNamespaces` 自动派生、与侧栏同一口径，不再逐端补 `useCount` 或统计卡清单；卡片标签取协作界面的实体标签（`entities/collaboration-labels.ts`）。工作台的概览不提供操作级的「最近活动」（主干的变化在历史页，推拉记录在「我的修改」页）。快捷操作按 2026-12-11 拍板不回（ADMIN-US-247）。
7. **工作台的数据模式**（必做）：三端 `entities/workbench-entities.ts` 的 `WORKBENCH_SCHEMA_VERSION` 加一，运行 `pnpm nx run rx-admin-template:schema-manifest` 重新生成 `schema/collaboration-schema.json`（注册清单逐个实体的 `describeEntityFields()` 输出，三端生成的结果必须逐字相同）并在指纹表 `schema/collaboration-schema.lock.json` 追加一行；`schema-manifest-check` 门禁与三端 `schema-manifest.spec.ts` 核对清单、编号与指纹表。支持的数据模式变更有三类：新增实体、给已有实体加可空且非必填的字段、收紧已有字段的约束。删实体或字段（含移出注册清单、换命名空间）、给已有实体加不可空或必填的字段、改字段的取值类型，以及内容变了而编号没提高，生成命令都拒绝并写明原因，不写出清单。加字段的步骤与新增实体相同：三端实体加字段、编号加一、重新生成清单，发布时先演练、再登记；大家设备上的旧副本在新应用第一次打开时补上新列（ADMIN-US-292）。`entities/collaboration-labels.ts` 补协作界面的实体标签（`schema-manifest.spec.ts` 核对每个注册的实体都有）。已有的工作台要登记新的数据模式才收得下新实体的修改：发布流水线第 4 步先演练、再登记（`schema-dry-run`、`schema-register`，执行者是部署身份，成员的 `schema` 命令一律被拒，见[部署手册](deploy/README.md#数据模式升级admin-us-246-步骤三)），登记前主干数据要能通过新清单的检查。新应用先上线、工作台还没登记的那段时间，应用比工作台新：实体页只能浏览，推送停用，工作台布局常驻说明条（`workbench-schema-notice`），登记完成后不刷新即恢复；反过来工作台已登记、页面还是旧应用时拉取停用，说明条写明刷新页面后可以拉取，同一浏览器里还开着的旧标签页提示先刷新（`schema-reload-prompt`）。应用把内置编号经 `mountCollaboration()` 的 `schemaVersion` 交给协作界面（三端 `pages/space-page.*`）。planning 夹具就是这样接入工作台的（数据模式编号 2）。
8. **验收**：浏览器用例写进 `apps/fullstack-e2e/e2e/app/`（三端共用同一份用例，跑全栈基座，以夹具账号登录工作台；共享助手在 `app/app-support.ts`），覆盖导航、增删改、关联筛选、搜索与命令面板、概览、刷新重开（planning 的用例是 `planning-domain.spec.ts`）；资产样例的用例照常要过。进工作台之后的协作用例写进 `apps/fullstack-e2e/e2e/shell/`，同样跑全栈基座（planning 的是 `schema-rollout.spec.ts`：推送进入主干、其他成员拉取、唯一约束拦下同名记录）。

## 产品需求

产品的故事、Epic、状态总览、路线图、决策、计划和验收记录集中在 [requirements](requirements/README.md)，统一用 `ADMIN-*` 编号。产品级故事在 [requirements/stories](requirements/stories/) 中描述用户行为、三端验收和实现归属。底层公共包完成了，不等于三端的产品能力已经完成；公共包自己的需求在 aiao 仓库的 [requirements](../requirements/README.md) 管理。

子应用的需求门禁目标依赖产品根的目标，三端 `test` 都先运行它们，一次执行三端时实际的校验只执行一次。子应用显式依赖 `rx-admin-template`，所以需求变更会进入三端及其 E2E 的 affected 范围。子应用里不能再建 `requirements/` 副本，门禁会拒绝。

## 共享工作台

一个部署一个共享工作台（[D-25](requirements/decisions.md#d-25废除空间统一进共享工作台取消直接推送以压缩合并进入主干)）：登录后直接进入，工作台占用站点根下的业务路由——实体页 `/entities/:namespace/:name`、变更请求 `/pulls` 与 `/pull/:id`、「我的修改」与历史 `/my-changes`（历史是它的历史页签 `/my-changes/history`，与修改页签共用页签栏里的一个页签，旧地址 `/history` 转到它，[D-32](requirements/decisions.md#d-32协作三页照-github-desktop-与-github-改版我的修改与历史合成一页审计照拉取请求分支页照-branches)）、审计 `/audit`、分支 `/branches`、成员 `/members`，段名来自协作包的路由清单（`client/space-directory.ts`），三端同一份；通知收在顶栏铃铛（ADMIN-US-265，旧地址 `/notifications` 转到 `/pulls`）；站点根落到概览 `/dashboard`（ADMIN-US-247），另有搜索 `/search`。旧地址 `/s`、`/s/:空间/<段>`、`/collaboration` 与已下线的本机数据子树 `/local`、`/local/<段>` 重定向到同名页面，保留查询参数与邀请片段。不是成员的账号登录后只看到「还不是成员」页，可以从邀请链接加入；管理员生成的邀请链接是站点根加邀请片段。工作台由部署方经可信初始化建立（[协作包运行说明](../packages/rx-collaboration/README.md)），本地开发环境里就是开发导航列出的那一个。

三个应用的工作台页面使用同一个协作包，支持按角色邀请、在分支上修改、双设备分叉恢复、变更请求、字段讨论、合并预览审批和原子合并。登录是全局的：全局登录页、路由守卫与外壳顶栏的账号菜单（只显示头像）共用协作包的全局会话（`@aiao/rx-collaboration/auth`），工作台只跟随它的身份。

本机工作台库已下线（[ADMIN-US-267](requirements/stories/collaboration/ADMIN-US-267-migrate-local-data-into-personal-space.md)）：外壳不再创建、打开或探测本机库，`/local/…` 子树、账号菜单里的本机数据入口与「此设备上的数据」里的本机数据一行都已删去，每个人只面对共享工作台这一份数据。模板因此必须部署安装集（平台的日志 SQL 与产品迁移）与命令入口才能使用，最小部署面见[部署手册](deploy/README.md)。

协作 API 需要 Supabase Auth 与 PostgreSQL。服务配置、迁移、可信初始化、测试入口和当前容量边界见 [协作包运行说明](../packages/rx-collaboration/README.md)，首版实现与验收的历史记录见 [协作记录](requirements/plans/collaboration-implementation.md)，现行边界以协作包运行说明为准。

## 许可证

[MIT](LICENSE)
