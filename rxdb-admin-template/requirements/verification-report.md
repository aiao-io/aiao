# Admin 产品验收台账

本台账按故事汇总验证层级与复验入口，并登记验证层级与故事 AC 不同、或跨多条故事的验收记录；逐条 AC 的证据与 PR 链接以各故事的验收证据为准，本页不复制。结构门禁只检查文档契约，应用单测、构建和浏览器行为分别验收；平台故事的完成状态不作为本应用新 AC 的证据。

## 模板基线

| 故事与 AC          | 验证层级                        | 入口                                                                                                                                                                                                                              | 当前结论                                                              |
| ------------------ | ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| ADMIN-US-001 #1    | 文档 / 源码复核                 | [README](README.md)、[CONVENTIONS](CONVENTIONS.md)、[应用级需求与项目治理办法](../../requirements/application-governance.md)                                                                                                      | 初始故事的目录、编号与导航通过复核                                    |
| ADMIN-US-001 #2    | 临时目录正负夹具                | `pnpm nx run rxdb-admin-template:requirements-test`                                                                                                                                                                               | 通过，含缺失 YAML、依赖环、Done AC 绕过与标题锚点负例                 |
| ADMIN-US-001 #3    | 当前应用需求                    | `pnpm nx run rxdb-admin-template:requirements-check`                                                                                                                                                                              | 通过，平台能力引用与应用状态独立                                      |
| ADMIN-US-002 #1～3 | 配置接线与 HTML 执行测试        | [app-config.spec.ts](../apps/react/src/app/app-config.spec.ts)、[entity-registry.spec.ts](../apps/react/src/app/entities/entity-registry.spec.ts)、[workbench-shell.spec.ts](../apps/react/src/app/shell/workbench-shell.spec.ts) | 通过，默认配置、新标识隔离、命名空间和真实 Vite HTML 转换均有行为测试 |
| ADMIN-US-002 #4    | 静态检查 / 构建 / 浏览器        | 应用 lint、typecheck、test、build；`pnpm nx run rxdb-admin-template-react-e2e:e2e --workers=2`                                                                                                                                    | 通过，覆盖首屏主题、旧键迁移、CRUD、搜索、刷新重开和备份恢复          |
| ADMIN-US-003 #1～6 | 单测 / 静态检查 / 构建 / 浏览器 | [国际化本地验收](plans/client-i18n-verification.md)、[国际化浏览器测试](../packages/collaboration/e2e/app/i18n.spec.ts)                                                                                                           | 三端六项 AC 本地通过                                                  |
| ADMIN-US-102 #1～3 | 文档 / 配置单测 / 真实浏览器    | [扩展指南](plans/custom-pages-navigation.md)、[Dashboard 场景](../packages/collaboration/e2e/app/dashboard.spec.ts)、[偏好场景](../packages/collaboration/e2e/app/admin-shell.spec.ts)                                            | 三端本地通过                                                          |

详细命令与证据见 [孵化基线本地验收](plans/incubation-verification.md)。ADMIN-US-001 / ADMIN-US-002 的实现随 [PR #199](https://github.com/aiao-io/rxdb/pull/199) 合入。

## Dashboard 三端优化

[Dashboard 验收记录](plans/nexus-dashboard-verification.md) 汇总两阶段的三端单测、完整 E2E、静态检查与构建结果，国际化与页面扩展（含导航场景）的证据已回填；新业务替换的前置与后续工作见 [优化实施清单](plans/nexus-template-optimization-tasks.md)。

## 现有能力的复验入口

| 层级       | 证据入口                                                                                                                                                                         | 证明范围                             |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| 本地单测   | [entity-registry.spec.ts](../apps/react/src/app/entities/entity-registry.spec.ts)、`backup-ops.spec.ts`（随 ADMIN-US-267 删除）、`record-search.spec.ts`（随 ADMIN-US-267 删除） | 对应模块契约，不替代浏览器闭环       |
| 浏览器业务 | [workbench.spec.ts](../packages/collaboration/e2e/app/workbench.spec.ts)、`backup-restore.spec.ts`（随 ADMIN-US-267 删除：D-29 之后工作台没有备份恢复）                          | 默认资产、本机持久化与恢复           |
| 浏览器外壳 | [admin-shell.spec.ts](../packages/collaboration/e2e/app/admin-shell.spec.ts)、[admin-shell.a11y.spec.ts](../packages/collaboration/e2e/app/admin-shell.a11y.spec.ts)             | 页面、主题、布局、页签等对应测试场景 |

## 协作、部署与示例实体替换

- 非资产业务替换（ADMIN-US-101）按 D-13 用 planning 夹具验收：三端 e2e 的 `planning-domain.spec.ts` 覆盖导航、增删改、关联筛选、搜索与命令面板、Dashboard、刷新重开与备份恢复，三端完整用例集（含默认资产回归）通过。
- [ADMIN-US-201～ADMIN-US-216](status-overview.md) 已有本地实现和分层验证，详见 [协作记录](plans/collaboration-implementation.md)；ADMIN-US-201 的 AC#2 / #3、ADMIN-US-217 与 ADMIN-US-220 AC#1 按 D-12 在本地自托管 Supabase 预演栈上验收（以发布 `r20261129-062347-de83d51` 的代码从零复验，证据 `deploy/evidence/local-preview-2026-11-29/`）；上线复验由 [ADMIN-US-270](stories/collaboration/ADMIN-US-270-hosted-supabase-reverification.md) 在 CI 的全新预演栈上完成（D-39）。
- ADMIN-US-222（本机库按账号隔离）已在本地三端验收：三端单测、协作包单测与三端各自完整的 e2e 用例集通过，备份按账号恢复依赖平台 US-040；ADMIN-US-223（全局会话改用平台会话层）已在本地三端验收：协作包单测、协作 e2e 与三端 app e2e 全部通过；ADMIN-US-224（团队库接入标准适配器、按权限显隐）已在本地三端验收：协作包单测与集成用例（授权函数与 `authorize()` 的六项权限矩阵）、三端工厂单测、三端 app 单测与协作 e2e 全部通过，协作 e2e 跑在只装产品迁移的一次性栈上。

## 同步、空间与分支体验重做（阶段 0）

| 故事与 AC                   | 验证层级                             | 入口                                                                                                                                                                                                                                                  | 当前结论                                                                                                                                                                                                                                   |
| --------------------------- | ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| ADMIN-US-225 #1、#3～#5、#7 | 三端浏览器（一次性栈，Node 与 Edge） | `pnpm nx run rxdb-admin-template-fullstack-e2e:e2e`、`pnpm nx run rxdb-admin-template-fullstack-e2e:e2e -c edge`；外壳用例 `packages/collaboration/e2e/shell/`，共享助手 `e2e/support/`，角色夹具 `/__roles`，三端比对 `scripts/framework-parity.mjs` | 2026-12-01 完整入口 72 项全部通过、三端比对一致；外壳用例在 Edge 下 12 项通过；故意失败的一次以非零退出、留下 trace 与截图、栈整栈删除（[证据](plans/evidence/fullstack-acceptance-base/full-node-run.txt)）                               |
| ADMIN-US-225 #2             | 本地开发栈 / 单测                    | `node scripts/dev/prepare.mjs` 两次；`pnpm nx run rxdb-admin-template:dev-test`                                                                                                                                                                       | 第二次退出码 0、不新增账号成员与空间、管理员改过的权限与审批阶段保持（[证据](plans/evidence/fullstack-acceptance-base/ac2-state-after-run2.txt)）                                                                                          |
| ADMIN-US-225 #6             | Nx 项目图                            | `pnpm nx show projects --affected --withTarget e2e --files=<文件>`                                                                                                                                                                                    | 只改一端外壳即选中全栈用例项目，只改本机数据用例只选中三个应用用例项目（[证据](plans/evidence/fullstack-acceptance-base/ac6-affected.txt)）                                                                                                |
| ADMIN-US-269 #1、#2、#4、#5 | 临时目录正负夹具 / 当前对照表        | `pnpm nx run rxdb-admin-template:ac-continuity-check`、`pnpm nx run rxdb-admin-template:ac-continuity-test`（均挂在产品根 `test`）；对照表 [ac-continuity.md](ac-continuity.md)                                                                       | 219 行旧 AC 逐行登记（保留 180 行、其中 31 行部分接替，接替 35 行，作废 4 行；数字以[对照表](ac-continuity.md)为准，它变动时同批改这里）；负例覆盖缺行多行、处置非法、指向不存在、关键短语对不上、证据入口缺失或被跳过、部分接替缺一类入口 |
| ADMIN-US-269 #3             | 证据入口复跑                         | 对照表登记的全部入口                                                                                                                                                                                                                                  | 见 ADMIN-US-269 的验收证据                                                                                                                                                                                                                 |

## 平台前置复验

- US-545 底部状态栏。三端以中英文实跑布局、窄屏、页脚、滚动和键盘焦点，复验入口见 [US-545](../../requirements/stories/domain/US-545-admin-layout-status-bar-slot.md#验收证据)。
- US-546 列表键盘操作。只读成员和审核者使用键盘打开详情并找回原行焦点。平台三端另扫描空列表、有行列表、详情和删除确认。复验入口见 [US-546](../../requirements/stories/domain/US-546-entity-list-row-actions-keyboard.md#验收标准)。
- US-333、US-547 写入前置条件及表单冲突。六个存储后端验证主干导入、约束拒绝和撤销。三个 Admin 应用实测拉取与切换时的双标签页写入，并以中英文验证冲突区保留输入、键盘可选择及 axe 扫描。复验入口见 [US-333](../../requirements/stories/collaboration/US-333-write-preconditions-expected-branch-record-baseline.md#验收标准) 和 [US-547](../../requirements/stories/domain/US-547-entity-form-write-conflict.md#验收标准)。

## 2026-12-07 浏览器定向复验

- `rxdb-admin-template-fullstack-e2e:e2e` 在三端中文与英文项目通过 33 项定向用例。覆盖语言切换、工作台命令面板、首次载入断网恢复、离线首次进入及放弃修改。入口在 `e2e/app/i18n.spec.ts`、`e2e/shell/search-dashboard.spec.ts`、`first-load.spec.ts`、`offline-start.spec.ts`、`space-session.spec.ts`、`my-changes.spec.ts`。
- 357 项协作单测与 43 项三端工作台宿主单测通过。覆盖离线外壳等待激活，以及命令面板的记录来源随当前库、分支、授权、语言和卸载变化。

## 首发范围调整

旧版本升级证据随故事归档。撤下转换代码后，React、Angular、Vue 的全栈回归共通过 36 项，覆盖当前版本的分支与未推送修改恢复、离线重开、待确认请求与首次载入续传。入口在 `e2e/shell/working-branch.spec.ts`、`offline-start.spec.ts`、`needs-attention.spec.ts` 与 `first-load.spec.ts`。见 [D-31](decisions.md#d-31首发无需旧版本升级)。

## 保留批准

ADMIN-US-264 的最终回归通过 3,015 项协作单测、15 项 PostgreSQL 集成测试与 27 项三端浏览器测试。默认关闭时沿用原审批规则。打开后由服务端重新核对批准、检查和权限，合并审计记录批准与合并所用的预览。安全复核和验收入口见 [ADMIN-US-264](stories/collaboration/ADMIN-US-264-keep-approvals-on-clean-advance.md#验收标准)。

## 首发部署预演

2026-12-07，提交 `75824a38a` 在 CI 的自托管 Supabase 预演栈完成发布验收。干净栈上连续执行全部 27 个迁移，两次结构导出及目录快照一致。静态产物与命令入口发布、失败注入、OTP、RLS、监控、回滚及规模验证全部通过。[发布预演记录](https://github.com/aiao-io/rxdb/actions/runs/47767824560)。

提交 `1c8a72f3d` 再次通过发布预演。迁移报告的 9 项检查全通过，CI 制品中的产品结构 SQL 与仓库基线逐字节一致，27 个迁移的文件名、顺序和 SHA-256 也一致。部署方可用 `migration-schema-check` 核对托管 staging 的两次结构导出。[CI 制品记录](https://github.com/aiao-io/rxdb/actions/runs/47780057158) · [基线与比对命令](../deploy/README.md#10-上线前在真实环境要做的事)

2026-12-12，提交 `6d0adf143` 在 CI 的全新环境再次通过发布验收（迁移核对、发布与失败注入、密钥检查、OTP、RLS、保留期、监控、回滚与规模九步全过）。迁移核对的 10 项检查全通过，新增的 `readOnlyGuardOnEveryProjection` 核对 15 个 `admin_*` 投影各有一个生效的拒写触发器（ADMIN-US-279）。基线换成这次的产品结构，30 个迁移的文件名、顺序与 SHA-256 与仓库一致。[CI 发布验收](https://github.com/aiao-io/rxdb/actions/runs/48925096433) · [结构基线](../deploy/evidence/local-preview-2026-12-12/ac1-product-schema.sql)

## 尚未证明

- 独立复制、仓外安装、正式部署或发行；当前继续在本仓库孵化。
- 托管 Supabase 上的生产 SMTP 投递、发件域名、监控告警与备份 PITR：按 D-12 与 D-39 不是任何故事的关闭条件，留在部署手册第 10 节的上线清单；本地自托管 Supabase 预演栈已验证真实 Auth 会话、邮件投递、RLS、双设备协作、PostgreSQL 原子合并、发布与回滚。

## 混合写入与访客读取

2026-12-13，分支 `claude/rxdb-admin-template-features-43826c`（提交 `b2342c589`～`88ee5d542`）。服务端集成用例跑在共用夹具 `test-database.testing.ts` 起的临时 PostgreSQL 上，经安装清单先装平台的日志同步 SQL、再装产品迁移。身份按 PostgREST 的做法注入（`SET LOCAL ROLE` 加令牌声明），不经网关与 Realtime。故事里写的是经 REST、订阅、页面或流水线的 AC，单凭这一层只标 ⚠️。

| 故事与 AC                                                                                         | 验证层级                           | 入口                                                                                                                                                                                                                                    | 当前结论                                                                           |
| ------------------------------------------------------------------------------------------------- | ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| ADMIN-US-280 #1～#5、#7、#10                                                                      | 服务端集成用例 / 迁移静态核对      | [read-policy.integration.spec.ts](../packages/collaboration/src/server/read-policy.integration.spec.ts)、[read-policy-migrations.spec.ts](../packages/collaboration/tests/read-policy-migrations.spec.ts)                               | 通过；#1、#2、#5 的一次性栈一半与 #7 的干净栈 `migration-check` 见表后             |
| ADMIN-US-281 #2～#6、#8、#9、#11～#14                                                             | 服务端集成用例 / 入口核对          | [install.integration.spec.ts](../packages/collaboration/src/server/install.integration.spec.ts)、[install-entries.spec.ts](../packages/collaboration/tests/install-entries.spec.ts)，`pnpm nx run admin-collaboration:test-integration` | 通过，20 个文件、274 项；预演栈上的同一组演练见表后的部署验收                      |
| ADMIN-US-282 #1～#12、#15～#17                                                                    | 服务端集成用例（协作引擎真实合并） | [catalog-publish.integration.spec.ts](../packages/collaboration/src/server/catalog-publish.integration.spec.ts)                                                                                                                         | 通过；#11、#12 的网关一侧另由 `e2e/shell/catalog.spec.ts` 第二条在本地完整栈上通过 |
| ADMIN-US-284 #1～#6、#9、#14、#15、#17～#19、#21～#23；ADMIN-US-287 #2、#3、#5、#6、#12、#14、#15 | 服务端集成用例                     | [orders.integration.spec.ts](../packages/collaboration/src/server/orders.integration.spec.ts)                                                                                                                                           | 通过；界面与订单库一半见表后的全栈 e2e                                             |
| ADMIN-US-285 #2、#7、#8、#10、#11、#17、#18；ADMIN-US-286 #1～#3、#5～#14、#16、#17、#20、#23     | 服务端集成用例                     | [storefront.integration.spec.ts](../packages/collaboration/src/server/storefront.integration.spec.ts)                                                                                                                                   | 通过，含安全评审的五条回归；用户端一半见表后的全栈 e2e                             |

经网关、Realtime、页面与流水线的一半：部署验收在 `8458ed322` 上的运行 [49111420981](https://github.com/aiao-io/rxdb/actions/runs/49111420981) 九步全部成功（干净预演栈上的安装与安装集核对、发布与失败注入、密钥检查、OTP、RLS、保留期、监控、回滚与规模），含 `/shop/` 下的用户端，结构基线换成这次的导出（`deploy/evidence/local-preview-2026-12-13/`）。全栈 e2e 在 `3df7946f8` 上的 PR CI 运行 [49127494951](https://github.com/aiao-io/rxdb/actions/runs/49127494951) 全部分片通过：管理端 `react`、`angular`、`vue` 与各自的 `-en`，用户端 `storefront` 与 `storefront-en`，全流程 `fullflow-react`、`fullflow-angular`、`fullflow-vue`，以及三端比对；每一片跑完都执行安装集核对。`8458ed322` 之后的提交只改文档、CI 分片与 bom 的 spec-typecheck 配置，产品代码没有变。八条故事都已标 Done。

逐条 AC 的证据以各故事的验收证据为准。

## 产品根需求迁移

[ADMIN-US-004](stories/platform/ADMIN-US-004-product-requirements.md) 负责三端及 E2E 的产品目录、需求归属、共享门禁和 affected 接线，迁移后的类型检查、应用测试、生产构建、lint 与三端完整浏览器回归已通过，详细记录见 [迁移验收](plans/product-requirements-verification.md)。此变更不增加业务运行时功能，也不改变原故事的实现状态。

## 协作契约与复验入口整改

[需求优化复核](plans/requirements-refinement-verification.md) 记录最终候选审批、同任务分叉、共享表禁写、邀请消费、可信初始化、保存/提交及离线会话规则的 AC 映射，以及性能脚本两种布局的回归。该记录属于实现前的需求修订证据；后续运行时实现与验证已另记于 [协作记录](plans/collaboration-implementation.md)。
