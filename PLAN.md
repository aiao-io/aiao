# Supabase 第二轮标准化计划

2026-12-14 · 讨论稿 · 尚未立项。平台需求以 [requirements](requirements/) 为准，产品行为以 [Admin 需求](rxdb-admin-template/requirements/) 为准。本计划不改变已有故事的状态。

**目标是让应用在每个认证上下文里只配置一次 Supabase，按实体声明写入模式，按业务提供服务端规则。** 新应用应能直接使用离线读写、团队权限、分支、数据 PR 和审核，无须复制 `@rxdb-admin-template/collaboration`。统一接入不要求所有实现都进入 `rxdb-adapter-supabase`，也不免除服务端部署。

## 1. 已有决策与实现

| 决策                                                                                                                                                                                   | 已交付的边界                                                                                                                                                          |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [D-09](rxdb-admin-template/requirements/decisions.md#d-09协作后端收敛方向)                                                                                                             | 用 Supabase RLS 分页读取、Realtime 广播和在线状态。TypeScript 协作引擎由 Edge Function 和 Node 共用。只部署 Supabase 时可以用 Edge Function，无须单独维护 Node 服务。 |
| [D-11](rxdb-admin-template/requirements/decisions.md#d-11supabase-接入走平台标准层)                                                                                                    | 连接层复用适配器和 RxDB 核心。Admin 不再维护第二套会话、身份分库和授权快照。                                                                                          |
| [D-14](rxdb-admin-template/requirements/decisions.md#d-14单一数据通道)、[D-36](rxdb-admin-template/requirements/decisions.md#d-36按实体定写入模式直写实体走日志同步公开商品对访客可读) | 写入方式从全产品统一改为按实体决定。同一个实体只有一条写入路径。商品合并后发布的公开投影是独立的只读下游。                                                            |
| [D-37](rxdb-admin-template/requirements/decisions.md#d-37本地优先订单服务端优先本机可离线)                                                                                             | 订单改为服务端命令写入，本机可离线发起。仅购物车保留直写。该决策取代 D-36 最初的订单直写方案。                                                                        |

[第一轮评估](rxdb-admin-template/requirements/plans/supabase-standardization-tasks.md) 和 [ADMIN-EPIC-005](rxdb-admin-template/requirements/epics/ADMIN-EPIC-005.md) 已交付以下能力。

- [US-237](requirements/stories/adapter/US-237-supabase-session-layer.md) 提供 OTP 登录、会话恢复、离线身份和跨标签页退出。[Admin 会话](rxdb-admin-template/packages/collaboration/src/client/session.ts) 负责公开配置、登录提示和产品事件。
- [US-035](requirements/stories/core/US-035-identity-bound-local-database.md)、[US-039](requirements/stories/core/US-039-instance-access-scope.md) 和 [US-238](requirements/stories/adapter/US-238-supabase-adapter-identity-grants-only.md) 支持按身份绑定库、整库作用域和只接身份与授权。[工作台副本](rxdb-admin-template/packages/collaboration/src/client/team-database.ts) 复用会话客户端，授权经 `rxdb_caller_grants()` 进入 `rxdb.grants`。服务端仍须裁决每次写入。
- [epic-014](requirements/epics/epic-014-commit-graph-remote-exchange.md) 已提供本地提交导入导出、多父提交、丢弃与恢复。远端交换、审核、合并、成员邀请和协作实时协议仍由 Admin 实现。

[ADMIN-EPIC-011](rxdb-admin-template/requirements/epics/ADMIN-EPIC-011.md) 已在产品中验证四种模式。第二轮建议提取其中可复用的协议，保留应用的业务裁决。

## 2. 应用接入方式

下表对应 [协作契约 C14](rxdb-admin-template/requirements/collaboration-contract.md#c14写入模式直写实体与公开投影)。英文模式名、`writeMode` 和适配器的 `workspace` 选项均为 API 草案。

| 模式           | 验证实体                          | 读写与限制                                                                                           |
| -------------- | --------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `direct`       | `CartItem`                        | 本地即写，按本人分区拉取和推送，受 RLS 限制。保留多设备冲突处理、拒绝回退和用户提示。                |
| `pr-only`      | `Product` 等工作台实体            | 本机分支形成提交，经远端交换、审核和合并进入主干。保持 `SyncType.None`，管理员也不能直写主干。       |
| `server-first` | `Order`、订单项                   | 本地保存操作，服务端逐条裁决并原子写入，日志同步只拉回只读副本。客户端不能直接写订单表。             |
| `readonly`     | `PublishedCatalogItem`、`MyOrder` | 只读下行。公开商品由合并事务发布，个人订单副本由订单命令更新。客户端写入、推送和离线重放都应被拒绝。 |

```ts
@Entity({ writeMode: 'pr-only' })
class Product {}

@Entity({ writeMode: 'server-first' })
class Order {}

@Entity({ writeMode: 'direct' })
class CartItem {}

@Entity({ writeMode: 'readonly' })
class PublishedCatalogItem {}

const session = new SupabaseSession({ url, key: publishableKey });
await session.start();

rxdb.adapter(
  'supabase',
  db =>
    new RxDBAdapterSupabase(db, {
      client: session.client,
      workspace: { teamId, appId }
    })
);
```

示例省略实体字段、登录、身份绑定、本地存储和插件注册。`workspace` 只用于需要团队作用域的上下文。应用还需提供订单命令和业务校验。以上声明不能替代服务端的授权策略。

- 同一认证上下文的适配器、REST 和 RPC 复用一个客户端。Admin 仍可从 `/collaboration-api/config` 取公开配置。管理端、用户端登录会话、匿名访客各自隔离，切换账号或工作台时拦截旧请求与迟到响应。
- 统一配置允许多个物理库。工作台副本、订单副本、用户库与访客库保持隔离，防止日志同步下来的行进入工作树。模式由实体决定，成员权限只进一步限制操作。
- 对已有应用保持兼容。未声明新模式时沿用现有行为。显式声明与同步配置冲突、缺必需插件或服务端能力时明确报错，禁止静默转成直写。客户端配置不能自动授予权限。

## 3. 建议的职责划分

| 位置                                                | 职责                                                                                                                                                                     |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `packages/rxdb`                                     | 写入模式、元数据、权限与身份契约、配置校验和通用错误语义。核心不依赖 Supabase。                                                                                          |
| `packages/rxdb-adapter-supabase`                    | 统一 Supabase 配置、认证客户端复用、远端能力检查、PostgREST、RPC 和 Realtime 传输。                                                                                      |
| `packages/rxdb-plugin-sync`                         | 日志同步、分区游标、冲突处理、回执与按实体调度。评估通用离线命令队列放在此处还是独立模块。                                                                               |
| `packages/rxdb-plugin-working-tree`                 | 本地分支、提交图、导入导出、恢复。评估提取可在客户端和服务端复用的三方字段合并算法。                                                                                     |
| `rxdb-plugin-collaboration`（候选）                 | 提交交换、数据 PR、审核与冲突裁决协议、成员邀请和协作实时接口。按需加载，普通 CRUD 使用方无需安装。                                                                      |
| `rxdb-supabase-server`（候选）                      | 参考 SQL、RLS、命令入口、事务、幂等、审计与部署核对。与 [epic-018](requirements/epics/epic-018-server-public-packages.md) 的 JWT、SQL 模板和开发配套分工，避免重复抽包。 |
| `rxdb-admin-template/packages/collaboration` 与应用 | 保留三端 UI、登录提示、工作台编排、角色与审核策略、商品发布规则、定价和订单状态机。按已验证的复用范围删除重复实现。                                                      |

### 立项前需要确定的事项

1. **服务端运行时。** 建议先复用 TypeScript 引擎及现有 Edge Function、Node 入口。把需要数据库原子性的操作与现有 PostgreSQL RPC 对照评估，决定哪些适合下移。保留纯 Supabase 部署能力。
2. **包边界和发布。** 确定命令队列、提交交换、三方合并分别归属哪个现有插件，是否确需新包，SQL 与服务端引擎如何随版本发布。先验证依赖方向与按需加载，再定包名。
3. **审核配置。** 服务端固定执行权限、候选绑定、事务和审计。评审审批阶段、免审条件、讨论必须解决等选项，明确默认值和应用可配置范围。不得通过配置放宽 Admin 已生效的主干保护。

## 4. 分阶段实施与验收

### 阶段一 · 实体写入契约

- [ ] 对照 [epic-015](requirements/epics/epic-015-identity-scoped-sync.md) 与 C14，为四种模式补齐平台故事，定义声明位置、默认行为、作用域、能力检查与不同步实体的处理方式。
- [ ] 先写矩阵测试，覆盖本地保存、撤销重做、同步推送、离线重放、REST、RPC、服务端命令和三端入口。
- [ ] 验收旧配置行为不变，非法组合在写入前失败。同一个实体无法同时进入提交交换与日志写入。只读投影不会把内部商品、成本价或他人订单带给访客。

### 阶段二 · 通用离线命令队列

- [ ] 从 [管理端订单](rxdb-admin-template/packages/collaboration/src/client/order-book.ts) 与 [用户端结算和取消](rxdb-admin-template/apps/storefront/src/app/storefront.ts) 提取共同协议，另立平台故事。支持管理端显式推送与用户端自动提交两种调度。
- [ ] 持久化操作、发起人、作用域、顺序、幂等键与结果。结果未知时核对原回执，重试使用原键。拒绝后保留原因和重新编辑入口。应用负责价格、上下架、限额及订单状态校验。
- [ ] 验收离线重启、先加购后结算、同键不同参数、服务端已提交但响应丢失、换号、撤权和多标签页并发。一次操作只能生效一次，不能由新账号重放旧操作。

### 阶段三 · 提交交换与协作协议

[epic-017](requirements/epics/epic-017-pr-only-team-data.md) 的三条故事仍为 Backlog，价值待证。第二个应用出现相应需求，或负责人明确决定迁移 Admin 服务端与领域引擎，可按各自条件提请解锁 US-321、US-322。US-239 需单独核对邀请、在线成员或即时撤权的复用需求。Admin 迁移另立产品故事。

- [ ] 先评审 [US-321](requirements/stories/collaboration/US-321-supabase-commit-exchange.md)。分页交换保留提交 ID、父链、原作者和指纹，校验预期分支头。两台设备并发推进时拒绝过时上传，允许另存分支，不能覆盖对方的提交。行日志无法还原这些信息。
- [ ] 再评审 [US-322](requirements/stories/collaboration/US-322-pr-only-write-mode.md)。实现数据 PR、schema 检查、三方字段合并、冲突选择、候选绑定的审核和压缩合并。候选变化或批准人失权时按现行契约重验。主干、提交、审计和回执必须一起提交或回滚。
- [ ] 分开评审 [US-239](requirements/stories/adapter/US-239-supabase-team-membership-realtime.md)。成员授权、邀请绑定已验证邮箱、撤权、私有通知和在线状态按同一权限模型验收。未抽包时由 Admin 提供授权来源。

### 阶段四 · 安装与部署

- [ ] 从[部署手册](rxdb-admin-template/deploy/README.md)提取可版本化的安装清单。先装平台日志同步 SQL 和生产权限，再装产品迁移、核对授权及分区函数、部署命令入口，最后发布前端。排除测试夹具和 demo SQL。
- [ ] 在本地一次性 Supabase 栈验收首次部署、重复安装、升级和回滚。核对 RLS、角色最小权限、函数版本和健康检查。前端只拿公开配置，不能持有服务端密钥。只填 URL 和公开 key 无法提供审核与订单裁决。

### 阶段五 · Admin 迁移与独立复用验证

- [ ] 每种能力先用已有产品测试锁定行为，再替换调用方。产品与对应公共包改动在同一 PR 评审、验证和合并。逐项核对旧副本、待提交操作、游标、提交历史和回执。保留可回滚的版本，禁止双写或失败后切换写入通道。
- [ ] 在 Angular、React、Vue 管理端和同一个 Angular 用户端跑通商品审核上架、访客浏览、购物车跨设备同步、离线下单、成员处理及用户查看结果。三端公共 API、权限、错误语义一致。
- [ ] 用不依赖 Admin 私有包的最小应用验证统一配置、四种实体模式及服务端业务规则。通过后移除已被替代的实现，记录接入示例、部署步骤与迁移指南。

各阶段先写失败用例，再实现和重构。公共包执行 TS strict、ESLint 零警告与覆盖率门禁，核心包至少 90%，其余至少 80%。涉及服务端授权与写入路径的改动独立安全评审。通过 Nx 运行受影响测试、三端全栈用例和 `pnpm test-all`，把证据留在对应故事中。

## 5. 首个性能案例 · 一次加购产生 28 个 RPC

### 复现与计数

2026-12-14 在本地 `127.0.0.1:4210` 使用 Chromium 和开发 Supabase 栈实测。登录后等首次同步结束，保持页面可见、没有待提交订单，单击一次「加入购物车」。按浏览器网络事件计数，单独统计 `OPTIONS`，排除登录、启动和页面重载。普通用户发出 25 个 POST，拥有一个可读工作台的预置成员发出 28 个 POST。成员首次加购还出现一次写入预检，紧接着再次加购没有预检。两类账号每轮都只有一次 `rxdb_mutations`。

| RPC                                                | 普通用户 | 单工作台成员 | 用途                                                           |
| -------------------------------------------------- | -------: | -----------: | -------------------------------------------------------------- |
| `rxdb_backend_id`                                  |       10 |           10 | 核对游标、推送和回执所属的远端数据库                           |
| `rxdb_entity_sync_info` / `rxdb_entity_sync_infos` |        3 |            3 | 获取实体同步配置，含一次批量查询                               |
| `rxdb_caller_buckets`                              |        4 |            4 | 获取当前调用者可读分区                                         |
| `rxdb_pull_bucket_changes`                         |        7 |           10 | 公开商品拉一次，购物车拉两次，个人订单拉一次，每次遍历可读分区 |
| `rxdb_mutations`                                   |        1 |            1 | 批量提交购物车变更                                             |
| 合计                                               |       25 |           28 | 单页增量，无并发通知、重试或定时同步插入                       |

[加购](rxdb-admin-template/apps/storefront/src/app/storefront.ts#L271)先写本机。[自动同步](rxdb-admin-template/apps/storefront/src/app/sync/auto-sync.ts#L130)已有 800 ms 去抖，普通用户快速连点三次实测合成一轮、一次写入。[触发器接线](rxdb-admin-template/apps/storefront/src/app/storefront.ts#L249)只区分是否恢复联网，导致本机改购物车也执行[完整同步](rxdb-admin-template/apps/storefront/src/app/storefront.ts#L584)。成员这一轮分为公开商品拉取 5 次、购物车推前拉取 7 次、推送 3 次、购物车和个人订单一起拉取 13 次。

[分区函数](rxdb-admin-template/supabase/migrations/202612130281_caller_buckets.sql#L20)给登录用户返回公开区、个人区和有读取权限的工作台区。[分区拉取](packages/rxdb-plugin-sync/src/bucketed-pull.ts#L166)逐个遍历。购物车与个人订单只存在于个人区，每多一个可读工作台，当前单页场景就多出三次空查。访客库的公开商品只有公开区。

### 对照实验与建议顺序

在隔离浏览器中临时替换开发脚本的 `local` 处理，关闭 Service Worker，登录后解除网络拦截。用同一成员账号依次测量，比较 POST 次数。实验只覆盖在线、无待处理订单、单设备加购，未改应用源码。

| 实验                                       | POST 次数 | 相对基线减少 | 建议                                   |
| ------------------------------------------ | --------: | -----------: | -------------------------------------- |
| 当前完整同步                               |        28 |            — | 作为回归基线                           |
| 仅同步购物车，保留推前拉取、推送和推后拉取 |        18 |          36% | 优先实施，先缩小应用层同步范围         |
| 仅同步购物车，仅做推前拉取和推送           |        10 |          64% | 待验证回执、游标和跨设备一致性后再决定 |

1. **先在用户端按触发原因选择同步范围。** 只有本机购物车修改、没有待处理订单时，跳过访客库与 `MyOrder`，保留购物车的先拉后推和推后对账。打开、恢复联网、回到前台、定时、结算及取消仍走完整流程。实时通知无法确定实体时也走完整流程。合并排队请求时保留全部触发原因，完整同步优先，购物车成功不能覆盖商品或订单的失败状态、更新时间。
2. **再让平台按实体限定分区。** 公开商品仅拉公开区，`CartItem`、`MyOrder` 仅拉本人区。实际拉取范围取实体声明与服务端授权的交集。保持 RLS、撤权清理和换号隔离，不能改全局分区函数让其他应用丢失工作台权限。
3. **合并重复的元数据往返。** 评估把实体配置、授权分区与远端标识随批量拉取返回，写入 RPC 在事务内校验预期远端并返回绑定的回执。保留[远端重建保护](packages/rxdb-plugin-sync/src/remote-backend.ts#L1)，避免仅靠缓存跳过身份核对。账号、权限或后端变更时旧结果不得继续使用。
4. **最后评估按需推后拉取。** 只在回执足以确认服务端结果且不会跳过并发变更时省去立即回拉。拒绝、结果不确定、并发更新、结算清空购物车和实时通知仍需对账。保留[推前拉取](rxdb-admin-template/apps/storefront/src/app/storefront.ts#L717)，确保两台设备离线改同一行时按编辑时间裁决，拉取失败时不得推送。

验收先固定普通用户与工作台成员两组请求预算，核对 800 ms 内连点、首购取密钥、跨设备离线冲突、撤权、换号、拒绝回退、加购后立即结算、推送途中收到订单通知及远端重建。分别记录本机显示耗时、同步完成耗时、POST 和预检数。对照 [购物车用例](rxdb-admin-template/packages/collaboration/e2e/storefront/cart.spec.ts) 与 [结算用例](rxdb-admin-template/packages/collaboration/e2e/storefront/checkout.spec.ts) 核对最终状态。
