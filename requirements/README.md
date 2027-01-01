# 需求管理

这里维护 AiaoRX 的用户故事、史诗和状态总览。这个目录不是“想法回收站”，而是当前实现范围、优先级和完成状态的业务入口。本目录维护平台与可复用领域能力。Aiao Pool（文件池）的产品需求位于 [apps/dev-rx-p2p/requirements](../apps/dev-rx-p2p/requirements/README.md)，使用 `POOL-US-*` 编号，独立统计和验收；本目录的 US-704～US-713 与 epic-013/012 是其技术底座，底层能力通过带作用域的引用关联，不复制故事状态。

Aiao Pool 的桌面端、跨网中继、扩展渠道与商业化的产品方向，统一见[未来功能需求与目录规划](../apps/dev-rx-p2p/requirements/future-requirements.md)。

## 应用需求入口

本目录维护平台与可复用领域能力。应用级产品需求由各应用或产品组独立管理，使用 `<APP>-US-XXX` 编号，独立统计和验收；通用治理规则见[应用级需求与项目治理办法](application-governance.md)，初始化模板见[应用级需求模板](app-template/README.md)。底层能力通过带作用域的引用关联，不复制故事状态。

- [Admin 三端产品模板](../rx-admin-template/requirements/README.md)（`ADMIN-US-*`）：三端共用产品根目录统一管理配置、业务扩展和数据协作需求，公共后台框架能力继续由 epic-010 管理。

Aiao Desktop、Aiao Media、Aiao Model Design、Aiao Code 与 Aiao BOM 已迁出到各自的仓库，产品需求、规格与验收记录随之迁出，不再在本仓库维护：

- [aiao-io/aiao-desktop](https://github.com/aiao-io/aiao-desktop)（`ADESK-US-*`）
- [aiao-io/aiao-media](https://github.com/aiao-io/aiao-media)（`MEDIA-US-*`）
- [aiao-io/aiao-model-design](https://github.com/aiao-io/aiao-model-design)（`MODEL-US-*`）
- [aiao-io/aiao-vscode](https://github.com/aiao-io/aiao-vscode)（US-404～US-413）
- [aiao-io/aiao-bom](https://github.com/aiao-io/aiao-bom)（`BOM-US-*`，以及原平台编号 US-507～US-525 的 BOM 领域故事与 epic-009）

## 术语

| 缩写 | 全称                   | 含义                                                                                                |
| ---- | ---------------------- | --------------------------------------------------------------------------------------------------- |
| AC   | Acceptance Criteria    | 验收标准（验收准则）。每条 story 正文「## 验收标准」表里的一行；`AC#N` 指该 story 第 N 条验收标准。 |
| US   | User Story             | 用户故事。需求编号 `US-XXX`，对应 `stories/*/US-XXX.md`。                                           |
| FR   | Functional Requirement | 功能需求条目。用 MUST 句式声明（如 `FR-052`），主要出现在 collaboration 相关 story 与 epic-006。    |

## 真相源规则

所有 story 的 YAML `status` 字段（`stories/*/US-*.md`）是状态的**唯一真相源**。

其他地方（`status-overview.md`、各 epic 文件）都是它的派生视图，不允许独立维护。出现冲突时以 YAML 为准，并同步修复派生视图。

### 应用需求

应用产品需求独立管理，不进入平台故事统计。应用管理规则见 [app-template/README.md](app-template/README.md)。

## 大故事用「交付阶段」，不用子故事文件

个别 story 因 INVEST「Small」不成立而体量偏大。这类 story **仍是一个文件、一条状态**，
在正文里用 `## 交付阶段` 表把交付切成 A / B / C…，AC 表按阶段分段编号，实现文件表加「阶段」列。
现有 50 条：[US-012](stories/core/US-012-field-semantic-metadata.md)、[US-015](stories/core/US-015-plugin-inject-dependency.md)、[US-020](stories/core/US-020-querycache-repository.md)、[US-023](stories/core/US-023-querycache-remote-invalidation.md)、[US-025](stories/core/US-025-core-plugin-extraction.md)、[US-027](stories/core/US-027-entity-permission-model.md)、[US-028](stories/core/US-028-sortable-entity.md)、[US-029](stories/core/US-029-rbac-owner-role-permission.md)、[US-030](stories/core/US-030-declarative-storage-constraints.md)、[US-031](stories/core/US-031-tree-sortable-migration.md)、[US-033](stories/core/US-033-identity-scoped-read-sync.md)、[US-038](stories/core/US-038-bidirectional-one-to-one-sync.md)、[US-045](stories/core/US-045-add-columns-to-existing-tables.md)、[US-207](stories/adapter/US-207-desktop-local-database.md)、[US-210](stories/adapter/US-210-tauri-sqlite-local-database.md)、[US-212](stories/adapter/US-212-http-adapter.md)、[US-214](stories/adapter/US-214-http-browser-demo.md)、[US-216](stories/adapter/US-216-server-side-rx.md)、[US-217](stories/adapter/US-217-local-database-backup-restore.md)、[US-218](stories/adapter/US-218-supabase-rls-push-integrity.md)、[US-219](stories/adapter/US-219-taro-plugin.md)、[US-227](stories/adapter/US-227-supabase-relational-sync-demo.md)、[US-228](stories/adapter/US-228-supabase-many-to-many-sync.md)、[US-230](stories/adapter/US-230-supabase-header-sync.md)、[US-231](stories/adapter/US-231-supabase-unified-undo-history.md)、[US-234](stories/adapter/US-234-supabase-tenant-member-permissions.md)、[US-244](stories/adapter/US-244-supabase-sync-metadata-round-trips.md)、[US-250](stories/adapter/US-250-server-written-change-log.md)、[US-305](stories/collaboration/US-305-commit-graph-head.md)、[US-306](stories/collaboration/US-306-working-tree-commits.md)、[US-313](stories/collaboration/US-313-read-only-checkout.md)、[US-314](stories/collaboration/US-314-writable-worktrees.md)、[US-346](stories/collaboration/US-346-pending-conflicts-manual-resolution.md)、[US-347](stories/collaboration/US-347-change-log-and-history-cleanup.md)、[US-403](stories/ui/US-403-entity-components-headless.md)、[US-526](stories/domain/US-526-admin-workbench.md)、[US-527](stories/domain/US-527-admin-backup-restore.md)、[US-528](stories/domain/US-528-admin-consumer-example.md)、[US-539](stories/domain/US-539-board-tri-framework-ui.md)、[US-540](stories/domain/US-540-board-end-to-end-demo.md)、[US-548](stories/domain/US-548-model-inputs-ui-sdk.md)、[US-602](stories/tooling/US-602-ai-comprehensible-artifacts.md)、[US-705](stories/future/US-705-p2p-byte-transfer.md)、[US-707](stories/future/US-707-p2p-cross-runtime-e2e.md)、[US-712](stories/future/US-712-p2p-lan-hub.md)、[US-904](stories/future/US-904-devtools-native-storage-contract.md)、[US-909](stories/future/US-909-session-replay-debugging.md)、[US-910](stories/future/US-910-data-i18n.md)、[US-911](stories/future/US-911-client-i18n.md)、[US-917](stories/future/US-917-row-write-policy-template.md)。

> 判据是**正文里有阶段表**，不是 `status`——列表里既有 `Done` 也有 `Backlog`。核对方式：`grep -rl "交付阶段" requirements/stories/`（`node scripts/audit/requirements-consistency.mjs` 会比对本清单）。

分阶段规则（不建子文件、阶段各自可验收、门禁否决只转受门禁的阶段、编号只在能独立交付时才新开）
见 [CONVENTIONS.md](CONVENTIONS.md)「大故事分阶段」一节。

## 目录结构

按主题组织文档；评审问题按项目分目录，一个问题一个文件。查什么去哪里：

| 文件                                                           | 回答的问题                                                                 |
| -------------------------------------------------------------- | -------------------------------------------------------------------------- |
| [status-overview.md](status-overview.md)                       | 每条故事**现在是什么状态**、哪些在做、哪些卡住                             |
| [roadmap.md](roadmap.md)                                       | **接下来做什么**、什么必须排在什么前面                                     |
| [capability-matrix.md](capability-matrix.md)                   | 仓库**现在能做什么**、哪些组合还不支持                                     |
| [release-plan.md](release-plan.md)                             | **下一次发布**要做什么、桥接版本卡在哪                                     |
| [vision.md](vision.md)                                         | 1.0 之后的长期方向（不是排期、不是承诺）                                   |
| [teable-research.md](teable-research.md)                       | Teable 功能借鉴：价值排序、最小范围、验收场景与后续待决事项                |
| [livestore-research.md](livestore-research.md)                 | LiveStore 竞品对比：事件模型、同步协议、可借鉴方向与验证边界               |
| [sqlite-sync-research.md](sqlite-sync-research.md)             | sqlite-sync 对照：为什么不接入、拉取游标修复与可借鉴方向                   |
| [incremental-ai-code-review.md](incremental-ai-code-review.md) | 全量/增量、分支/项目评审与单问题处理，多模型交接和持久记录                 |
| [versioning-policy.md](versioning-policy.md)                   | 什么算公开 API、什么改动算破坏性                                           |
| [zh-glossary.md](zh-glossary.md)                               | 中文注释 / TSDoc 词汇规约（哪些词保留、哪些要改）                          |
| [code-scanning/](code-scanning/README.md)                      | GitHub CodeQL 告警工作集（open 才留文件，关闭即归档删除）                  |
| `migration-release.json`                                       | 当前发布的迁移清单（门禁读它）                                             |
| `epics/`                                                       | 史诗目标与阶段划分                                                         |
| `stories/`                                                     | 按领域拆分的用户故事（**状态真相源**，含 `story.template.md`）             |
| `archive/`                                                     | 经 owner 决定撤回的故事（保留编号与正文，不计入统计）                      |
| `api-baseline/`                                                | 各包公开 API 表面基线（由门禁生成与校验）                                  |
| `reviews/`                                                     | 按项目保存问题，持续记录修复、复核、异议与不修结论                         |
| [domain-research/](domain-research/README.md)                  | 候选领域研究区：领域想法在成为用户故事之前的家（不是故事、不参与状态统计） |
| `CONVENTIONS.md`                                               | 命名 / 状态 / 写作规范（单一真相源）                                       |

`stories/` 子目录与编号段见 [CONVENTIONS.md](CONVENTIONS.md#文档类型与编号段)（唯一真相源，不在此重复）。

## 状态定义

各文档类型的状态集合见 [CONVENTIONS.md](CONVENTIONS.md#状态定义)（story 五态：`Backlog` / `In Progress` /
`In Review` / `Done` / `Blocked`）。

## 跨故事 AC 转移

被推迟的 AC 在接收方 story 的 frontmatter 用 `inherited_acs` 字段声明（机器可读真相），详见
[CONVENTIONS.md](CONVENTIONS.md#跨故事-ac-转移)。

## 命名规范

四类文档的命名与编号段见 [CONVENTIONS.md](CONVENTIONS.md#命名规范)。

## 工作流

1. 从 [story.template.md](stories/story.template.md) 复制出新 story
2. 选正确领域目录、未占用编号
3. 完整填写 frontmatter（id / title / status / priority / epic / created / updated / tags）、目标、AC 表、范围边界、实现文件
4. 推进过程中持续更新 `status`、`priority`、`updated`、`References`
5. 合并后：YAML `status: Done`，补 PR 链接

## 提交与 PR 关联方式

story ID 是仓库内的需求编号，不是 GitHub issue 编号。**不要**写成 `Closes #US-001`。

推荐写法：

```text
feat(core): implement model decorators

Refs: US-001
```

PR 描述：

```text
## Related Stories
- US-001
- US-002
```

## 快速导航

Epic：

- [epic-001 核心 MVP 功能](epics/epic-001-core-mvp.md)
- [epic-002 数据同步与协作](epics/epic-002-data-sync.md)
- [epic-003 UI 组件与开发者工具](epics/epic-003-ui-developer-tools.md)
- [epic-004 未来功能](epics/epic-004-future-features.md)
- [epic-005 类型系统演进](epics/epic-005-type-system-evolution.md)
- [epic-006 本地工作树与提交历史](epics/epic-006-working-tree-commits.md)
- [epic-007 公开 API 门禁](epics/epic-007-public-api-gates.md)
- [epic-008 生命周期作用域](epics/epic-008-lifecycle-scope.md)
- [epic-010 模型驱动后台管理框架](epics/epic-010-model-driven-admin-framework.md)
- [epic-011 任务看板领域模型](epics/epic-011-task-board-domain-model.md)
- [epic-012 P2P 会话与局域网协作](epics/epic-012-p2p-lan-collaboration.md)
- [epic-013 局域网 P2P 大文件共享](epics/epic-013-p2p-file-share.md)
- [epic-014 提交图远端交换与草稿回写](epics/epic-014-commit-graph-remote-exchange.md)
- [epic-015 按身份授权的同步与本机数据隔离](epics/epic-015-identity-scoped-sync.md)
- [epic-016 本机修改工作台：推送、拉取、撤销与历史的统一交互](epics/epic-016-local-change-workbench.md)
- [epic-017 仅经 PR 的团队数据：Supabase 上的提交图交换、数据 PR 与团队协作](epics/epic-017-pr-only-team-data.md)
- [epic-018 服务端公共包（open-core 上游）](epics/epic-018-server-public-packages.md)
- [epic-019 协作包独立交付](epics/epic-019-collaboration-package-delivery.md)
- [epic-020 同步数据长期可靠](epics/epic-020-sync-reliability.md)

视图：

- [状态概览](status-overview.md) · [排期与约束](roadmap.md) · [能力矩阵](capability-matrix.md) · [发布计划](release-plan.md)
