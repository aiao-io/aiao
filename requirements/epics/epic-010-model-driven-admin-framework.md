---
id: epic-010-model-driven-admin-framework
status: In Progress
startDate: 2026-10-21
targetDate: TBD
owner: jimmy
---

# 模型驱动后台管理框架

## 愿景

后台管理 = 看数据 + 提交数据的重复劳动。把 `EntityMetadata` 作为唯一真相源，从同一份 schema 派生表单、
表格、查询构建器、校验、权限与审计——开发者预置实体 schema，其余接线由框架与工作台承担。首版切片是
**给定实体 schema 的单人 Web 本地数据工作台**（录入、编辑、筛选、持久化与备份恢复闭环），即
[domain-research 优先级评审](../domain-research/README.md) 确定的第一顺位候选。

> 其中的备份恢复页已被 Admin 的 [D-29](../../rx-admin-template/requirements/decisions.md#d-29多标签页写入待确认请求与本机库下线按-git-的做法收口) 第 3 项取代：Admin 模板不再提供备份与恢复页，
> 改为导出未推送修改的清单、从云端重建。平台的备份与恢复能力（[US-217](../stories/adapter/US-217-local-database-backup-restore.md)）照旧可用。下文提到首版的备份恢复时都按这一条理解。

## 为什么单列一个 Epic

epic-001~006 按产品能力分组。本 Epic 是
**开发者工具向的领域解决方案**：一层建立在 rx-model 四包与三端 demo 实体页面之上的产品化组装
（布局 / 导航 / 权限接线 / 备份接线 / 接入示例）。首版**不新增引擎抽象**——它复用已交付
组件，验证的是「定义实体之后少写了多少 CRUD」这一接入成本主张
（候选分析见 [admin-framework.md](../domain-research/admin-framework.md)）。

## 目标

四条都是可核对的状态：

- [x] 预置两三个有关联的实体 schema 后，工作台即提供导航、列表、详情、创建 / 编辑 / 删除、校验反馈与
      查询筛选，覆盖加载 / 失败 / 空态（[US-526](../stories/domain/US-526-admin-workbench.md)）
- [x] 本地持久化：刷新 / 关闭重开后可继续编辑；备份可在独立环境恢复并继续使用，失败结果与数据保留
      状态明确（[US-526](../stories/domain/US-526-admin-workbench.md) / [US-527](../stories/domain/US-527-admin-backup-restore.md)）；
      备份恢复部分交付后已被 D-29 取代
- [x] 用 Admin 模板接入一项真实业务，记录新增代码、依赖与样式要求，读者可以复算
      （[US-528](../stories/domain/US-528-admin-consumer-example.md) AC#2，业务是 aiao-media 的模板目录，载体是 Angular 模板）
- [ ] 模板通过发布产物隔离安装，并由试用者按文档独立重搭：US-528 把这两项登记为候选 AC#1 / #3，解锁之前尚无故事认领；
      要先让协作包有公开的安装方式，再定试用者与隔离环境

## 故事

> 本清单只列范围，**不带状态**。状态见 [status-overview](../status-overview.md)（真相源是各 story 的 YAML `status`）。

- [US-526 模型驱动数据工作台：预置 schema 的录入 / 编辑 / 筛选闭环](../stories/domain/US-526-admin-workbench.md) (Low)
- [US-527 工作台备份恢复闭环：失败语义与数据保留](../stories/domain/US-527-admin-backup-restore.md) (Low)（已被 D-29 取代）
- [US-528 独立消费接入示例与接入成本记录](../stories/domain/US-528-admin-consumer-example.md) (Low)
- [US-529 实体列表视图配置：字段显隐、多字段排序与分组](../stories/domain/US-529-entity-list-view-settings.md) (Medium)
- [US-530 后台外壳偏好中心：声明式 schema 驱动的偏好抽屉与外观设置](../stories/domain/US-530-admin-shell-preferences-appearance.md) (Medium)
- [US-531 后台外壳布局：三种布局模式、侧栏图标轨、移动端抽屉与页签栏](../stories/domain/US-531-admin-shell-layout-tabbar.md) (Medium)
- [US-532 后台外壳快捷键、命令面板与扩展偏好项](../stories/domain/US-532-admin-shell-shortcuts-palette-extensions.md) (Medium)
- [US-533 后台外壳顶栏部件、锁屏与通用设置：语言、时区、水印、版权页脚](../stories/domain/US-533-admin-shell-widgets-lock-general.md) (Medium)
- [US-542 EntityList 外部只读入参、撤销开关与行装饰位：三端由宿主页面关掉写入口与撤销、给行加标记](../stories/domain/US-542-entity-list-external-readonly-undo-row-decoration.md) (High)
- [US-543 AdminLayout 顶栏在弹性占位之前的扩展位：位置标识与面包屑同侧常驻](../stories/domain/US-543-admin-layout-header-leading-slot.md) (Low)
- [US-544 外壳右侧面板插槽：宽屏是一栏，窄屏是带遮罩的抽屉](../stories/domain/US-544-admin-shell-right-panel-slot.md) (Low)
- [US-545 AdminLayout 底部状态栏插槽：所有布局下常驻的位置与状态信息](../stories/domain/US-545-admin-layout-status-bar-slot.md) (Medium)
- [US-546 EntityList 行内操作的键盘入口：只用键盘定位记录、打开详情、删除，焦点回到原来那一行](../stories/domain/US-546-entity-list-row-actions-keyboard.md) (Medium)
- [US-547 实体表单的写入冲突：保存被拒时保留输入，按字段并排给出原值、当前值与我的修改](../stories/domain/US-547-entity-form-write-conflict.md) (High)
- [US-548 实体表单、查询构造器与表格编辑器的输入控件换成 ui-sdk：日期、时间、数字、颜色](../stories/domain/US-548-model-inputs-ui-sdk.md) (Medium)
- [US-549 三端 Admin 外壳的菜单、锁屏、命令面板、偏好抽屉与设置控件换成 ui-sdk](../stories/domain/US-549-admin-shell-ui-sdk.md) (Medium)
- [US-550 三端 EntityList 接入独立数据库的模型数据源](../stories/domain/US-550-entity-list-data-source.md) (High)
- [US-551 三端 EntityList 的数据源支持服务端查询与分页](../stories/domain/US-551-entity-list-remote-source.md) (High)
- [US-552 三端 EntityList 的数据源按整行格式化、指定列对齐，没有可筛字段时收起筛选](../stories/domain/US-552-entity-list-row-format.md) (Medium)

## 列表视图扩展

owner 批准的列表字段配置、排序和分组切片见
[US-529 实体列表视图配置](../stories/domain/US-529-entity-list-view-settings.md)。该故事扩展通用模型 UI，
新增公共逻辑与三端接线独立评审，首版 US-526～528 的范围保持各自 story 定义。

## 后台外壳扩展

owner 批准的后台外壳（偏好中心、布局与页签栏、快捷键 / 命令面板 / 扩展、顶栏部件 / 锁屏 / 通用设置）见
[US-530](../stories/domain/US-530-admin-shell-preferences-appearance.md)～
[US-533](../stories/domain/US-533-admin-shell-widgets-lock-general.md)。它落在新包族 `@aiao/rx-admin`（无头核心）与
`-react` / `-vue` / `-angular` 三端壳，`rx-admin-template/apps/react` 是它的领域测试应用。外壳与路由库无关，
首版 US-526～529 的范围保持各自 story 定义。

## Admin 同步工作台需要的扩展位

Admin 的同步、空间与分支体验重做（[ADMIN-US-226](../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md) 立项）在三端 `EntityList` 与 `AdminLayout` 上缺三处扩展位：
外部只读入参、撤销开关与行装饰位（[US-542](../stories/domain/US-542-entity-list-external-readonly-undo-row-decoration.md)），顶栏在弹性占位之前的扩展位（[US-543](../stories/domain/US-543-admin-layout-header-leading-slot.md)），
外壳右侧面板插槽（[US-544](../stories/domain/US-544-admin-shell-right-panel-slot.md)）；2026-12-01 Admin 的 D-26 又提出底部状态栏插槽（[US-545](../stories/domain/US-545-admin-layout-status-bar-slot.md)）。Admin 的 D-25、D-26 之后，US-543、US-544 不再被 Admin 需要（空间切换器取消，分支芯片移到状态栏，同步中心改为页面）。四条都三端对称、不阻塞 Admin：Admin 各有不依赖平台交付的做法（写在各故事里）。
2026-12-06 的需求评审与 Admin 的 D-29 又提出两处：EntityList 行内操作的键盘入口（[US-546](../stories/domain/US-546-entity-list-row-actions-keyboard.md)，只读成员与审核者只用键盘打不开记录详情，Admin ADMIN-US-238 AC#3 的前置），
以及实体表单的写入冲突（[US-547](../stories/domain/US-547-entity-form-write-conflict.md)，依赖 [US-333](../stories/collaboration/US-333-write-preconditions-expected-branch-record-baseline.md) 的写入前置条件，ADMIN-US-250 的发布前置）。
这两条同样三端对称，但与前四条不同：Admin 没有替代做法，产品已定不做替代实现，它们是对应 Admin 故事转通过或发布的前置。
它们不在 owner 已批准的首版与外壳扩展范围内，留在 Backlog，由 owner 决定排期；US-546、US-547 是 Admin 的前置，排期时一并考虑。US-542 已交付；US-543、US-544 在[立项池](../roadmap.md#立项池待-owner-决策未进任何批次)。

## 应用模板孵化

`rx-admin-template` 产品由 Angular、React、Vue 三个应用共同组成，在 `rx-admin-template` 统一管理需求。应用配置、业务替换、页面扩展与产品验收使用独立的
[ADMIN 故事与路线图](../../rx-admin-template/requirements/README.md)；本 Epic 继续维护可复用平台能力，
不继承或代替应用故事状态。模板正在搬到自己的仓库 aiao-admin-template（[D-60](../../rx-admin-template/requirements/decisions.md#d-60模板拆到自己的仓库-aiao-admin-template)），搬走后仍是本 Epic 的领域测试应用；完整应用生成与发布模板仍不在本 Epic 范围内。

## 价值待证（整个 Epic）

**owner 已批准首版范围并解锁**，驱动者是尽快交付可用的单人本地数据工作台。首版闭环
（录入 / 编辑 / 筛选 / 持久化 / 备份恢复 + 独立消费示例）用来验证「定义实体之后少写了多少 CRUD」
这一接入成本主张，正是 domain-research 优先级评审确定的第一顺位。

[CONVENTIONS 的价值待证准入](../CONVENTIONS.md#价值待证)按 **owner 决定豁免**：首版三条故事
不新增引擎抽象，复用 rx-model 四包与 US-217，驱动者是产品交付与接入成本验证。
这份授权继续生效；真实数据任务与独立接入收益由 US-526 / US-528 验收，不重新以缺少具名团队阻止已批准范围。

首版故事 `priority` 保持 `Low`，US-529 与 US-530～533 为 `Medium`。US-528 的接入成本已用 Angular Admin 模板测得，
见[成本记录](../../website/docs/entity-model/admin-workbench-cost.md)。记录只说明写了多少，没有对照，
「少写了多少 CRUD」仍未验证。公开包消费仍是 US-528 的候选范围，去向见
[roadmap](../roadmap.md#没有故事认领的缺口)。`targetDate` 为 `TBD`。

## 非目标

- 任意运行时建表 / schema 编辑、完整应用源码生成与发布模板
- 多用户 RBAC / owner / 行级隔离（→ [US-029](../stories/core/US-029-rbac-owner-role-permission.md)）、协作、附件同步、AI
- 任务看板（第二顺位候选，不在同一轮开发）
