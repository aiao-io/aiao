---
id: ADMIN-US-101
title: 示例实体替换与元数据贯通
status: Done
priority: Medium
epic: ADMIN-EPIC-001
created: 2026-11-06
updated: 2026-11-30
tags: [admin, domain, customization]
dependsOn: [ADMIN-US-002]
capabilities: [rxdb:US-526, rxdb:US-702]
---

# 用户故事：示例实体替换与元数据贯通

## 作为/我想要/以便

**作为** 复用 Admin 基线的业务开发者
**我想要** 按明确步骤接入一组新的关联实体，并使名称与操作贯通页面和搜索
**以便** 保留通用外壳和 CRUD，而不用逐处排查资产样例的硬编码。

## 范围边界

### In Scope

- 保留资产模块作为默认样例，提供另一组具备关联的最小业务验证夹具。
- 由元数据提供实体显示名，清理搜索页等位置对资产实体名称的专用映射。
- 记录实体注册、命名空间、图标、关联和搜索字段的完整修改路径。

### Out of Scope

- 运行时建模、自动生成完整应用、引擎迁移设计或独立仓库复制。
- 通过删除默认资产样例绕过原应用回归。

## 验收标准

| #   | 前置条件                           | 操作                           | 预期结果                                             | 状态 |
| --- | ---------------------------------- | ------------------------------ | ---------------------------------------------------- | ---- |
| 1   | 新的关联实体使用非 assets 命名空间 | 按文档注册并打开应用           | 导航、列表、表单、关系筛选可用，系统内部实体不暴露   | ✅   |
| 2   | 新实体有可搜索字段与显示名         | 搜索并跳转记录                 | 搜索页与命令面板使用新实体元数据，跳转到正确实体页面 | ✅   |
| 3   | 新业务浏览器已录入记录             | 编辑、筛选、刷新重开并备份恢复 | 数据闭环通过，默认资产回归仍通过，文档步骤与实际一致 | ✅   |

验收证据要求：新增业务的浏览器用例；配置单测不能替代本故事的整应用验收。

验收证据（按 [D-13](../../decisions.md#d-13示例实体替换用-planning-夹具验收)，新业务是 planning 夹具：项目 → 里程碑，命名空间 `planning`）：

- 实现：三端 `entities/planning-entities.ts` 声明项目与里程碑（关联、可搜索字段、默认显示名），并进 `entities/workbench-entities.ts` 的 `ENTITIES`；`app.config.json` 的 `visibleNamespaces` 加上 `planning`；`domain-messages.ts` 补中英文显示名，工作台菜单补图标（项目 `FolderKanban`、里程碑 `Flag`）；Dashboard 的统计卡清单 `DASHBOARD_METRICS` 带上命名空间、补两张卡，最近活动按卡片里的（命名空间, 实体）对读日志，三端页面各补两条计数。团队协作的实体单列为 `COLLABORATION_ENTITIES`（仍只有资产样例），协作数据模式清单不变。接入路径写在[产品 README](../../../README.md#接入一组新业务)，planning 照它逐步接入。
- AC#1：三端 e2e（同一份 [`planning-domain.spec.ts`](../../../packages/collaboration/e2e/app/planning-domain.spec.ts)）「AC#1 …」：导航只有五个业务实体（资产三个、planning 两个），没有 `rxdb` 命名空间的系统实体；经「+ 新增」录入项目与里程碑，里程碑的所属项目是必填的关联选择，详情显示关联字段的值；按所属项目的项目名筛选里程碑只剩一条、详情正确。单测：`entity-registry.spec.ts`（planning 实体可见、按路由可查）、`workbench-menu.spec.*`（中英文菜单与图标）。
- AC#2：同一 e2e「AC#2 …」：搜索页按项目名命中、结果写「项目 · 项目名」；命令面板按里程碑名称命中「里程碑 · 名称」，选中后跳到 `/entities/planning/Milestone`。搜索与命令面板都从实体元数据与 `searchable` 字段派生，没有改任何代码；`entity-labels.spec.ts` 核对每个可见实体的中英文显示名都齐。
- AC#3：同一 e2e「AC#3 …」：编辑里程碑并保存；Dashboard 的项目、里程碑两张卡与总数正确，最近活动第一条是「更新里程碑」，点卡片进实体页；刷新之后数据仍在；备份之后在全新的浏览器 profile 里恢复，项目、里程碑与关联都在，恢复后照常新建。三端 app e2e 完整用例集都通过（含资产样例的全部回归与 Dashboard 五张统计卡，复验 `pnpm nx run rxdb-admin-template-<angular|react|vue>-e2e:e2e`）；单测：`dashboard-model.spec.ts`、`dashboard-activity-query.spec.ts`（两组业务都进最近活动，别的命名空间与实体不进）、三端 `dashboard-page.spec.*`。文档的八步与实际改动一一对应（产品 README「接入一组新业务」）。

## 技术笔记

工作台实体注册在 [`workbench-entities.ts`](../../../apps/react/src/app/entities/workbench-entities.ts) 的 `ENTITIES`（资产样例 `ASSET_ENTITIES` 加 planning），团队协作用其中的 `COLLABORATION_ENTITIES`；搜索页与命令面板通过 `entity-labels.ts` 读取实体和字段的显示元数据；菜单图标映射位于 [workbench-menu.tsx](../../../apps/react/src/app/shell/workbench-menu.tsx)。Dashboard 的统计卡清单 `DASHBOARD_METRICS`（`dashboard-model.ts`）每张卡带（命名空间, 实体），最近活动按这些对读日志；接入新业务时补卡片与三端页面的计数。

若真实业务要求记录内容本身多语言（区别于实体、字段显示名的界面翻译），需先接入平台 [US-910](../../../../requirements/stories/future/US-910-data-i18n.md) 数据国际化能力（当前 Backlog）并在三端产品侧接线；界面显示名继续由 `domain-messages.ts` 维护。

新业务用 planning 夹具验收，见 [D-13](../../decisions.md#d-13示例实体替换用-planning-夹具验收)。仍生效的约束：

- **团队协作不带 planning。** 团队库注册的实体与协作数据模式清单是 `COLLABORATION_ENTITIES`（资产样例）。把 planning 带进团队协作要升清单版本、已有工作区要登记新版本，属于本故事 Out of Scope 的迁移设计，接入路径第 7 步写明了要做的事（应用级验收见 [ADMIN-US-246](../collaboration/ADMIN-US-246-entity-space-declaration-schema-rollout.md) AC#8）。本机数据导入只读清单里的实体，planning 的本机记录不进导入。
- **显示字段叫 `name`。** 关联下拉与关联字段按被引用记录的 `name`（或 `displayName`）显示，没有时显示记录 id；夹具里项目与里程碑的显示字段因此叫 `name`（显示名是「项目名」「名称」），接入路径第 1 步写着这条约束。
- **Dashboard 留在应用层。** 活动查询按（命名空间, 实体）对过滤，日志覆盖索引 `(branchId, namespace, id DESC, …, entity)` 照样覆盖；不为两组业务抽公共的 Dashboard 组件（有实际复用证据再抽象）。

## 实现文件

- `rxdb-admin-template/apps/{react,angular,vue}/src/app/entities/` — `planning-entities.ts`、`workbench-entities.ts`（`ENTITIES` / `COLLABORATION_ENTITIES`）、`asset-entities.ts`（`ASSET_ENTITIES`）。
- `rxdb-admin-template/apps/{react,angular,vue}/app.config.json` — `visibleNamespaces`。
- `rxdb-admin-template/apps/{react,angular,vue}/src/app/i18n/` — 实体与 Dashboard 的中英文。
- `rxdb-admin-template/apps/{react,angular,vue}/src/app/shell/workbench-menu.*` — 实体图标。
- `rxdb-admin-template/apps/{react,angular,vue}/src/app/pages/dashboard-*` — 统计卡、计数与活动查询。
- `rxdb-admin-template/apps/react-e2e/src/planning-domain.spec.ts` — 新业务闭环验收（三端共用）。
- `rxdb-admin-template/README.md` — 「接入一组新业务」。

## References

- [ADMIN-US-002](../platform/ADMIN-US-002-application-configuration.md)
- [US-526](../../../../requirements/stories/domain/US-526-admin-workbench.md)
- [US-702](../../../../requirements/stories/future/US-702-full-text-search.md)
