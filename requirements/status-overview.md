# 状态概览

> **真相源**：每个 story 的 YAML `status`。本文件是派生视图；发现冲突时先修正故事的证据与状态，再同步视图。
> 排期见 [roadmap](roadmap.md)，能力见 [capability-matrix](capability-matrix.md)，发布见 [release-plan](release-plan.md)。
> 汇总表、进行中 / 待评审 / 阻塞三节与按 Epic 索引的故事列表由 `pnpm audit:requirements:update` 生成，手改会被覆盖；索引各小节标题下的说明文字是手写的。

## 状态汇总

| 状态           | 数量 |
| :------------- | :--- |
| ✅ Done        | 185  |
| 🚧 In Progress | 6    |
| 👀 In Review   | 3    |
| 📝 Backlog     | 28   |
| 🚫 Blocked     | 0    |
| **合计**       | 222  |

统计只包含带 story frontmatter 的文件。辅助证据和无故事文件的候选不计数；同编号的辅助文件不算另一条故事。
Backlog 包含已授权和价值待证范围；候选阶段不因当前范围关闭而自动通过。当前可开工条件见 roadmap 与各故事的阶段表。

## 进行中（6 条）

- [US-250 推送日志由服务端按真正落库的行产生](stories/adapter/US-250-server-written-change-log.md)：未通过 AC#13、#16、#19、#20、#32、#33、#35（7/35）
- [US-344 协作包的安装支持应用自己的迁移，不再认识商城](stories/collaboration/US-344-application-migrations-in-collaboration-install.md)：未通过 AC#4、#8～#10（4/10）
- [US-345 协作包交付测试入口、全栈环境命令与 Edge 函数](stories/collaboration/US-345-collaboration-package-test-and-deploy-delivery.md)：未通过 AC#1、#5（2/7）
- [US-605 Admin 模板搬走之后本仓库的检查与清理](stories/tooling/US-605-monorepo-after-admin-template-split.md)：未通过 AC#5～#8（4/8）
- [US-606 发版前所有使用方升级到候选版并测试通过](stories/tooling/US-606-downstream-verified-before-release.md)：未通过 AC#8、#9（2/9）
- [US-607 用 GitHub Actions 发布 npm 包](stories/tooling/US-607-publish-from-github-actions.md)：未通过 AC#8、#9（2/9）

## 待评审（3 条）

- [US-219 Taro 插件一行接入小程序 adapter 的构建配置](stories/adapter/US-219-taro-plugin.md)：未通过 AC#9、#10、#17（3/17）
- [US-551 三端 EntityList 的数据源支持服务端查询与分页](stories/domain/US-551-entity-list-remote-source.md)：未通过 AC#8（1/8）
- [US-552 三端 EntityList 的数据源按整行格式化、指定列对齐，没有可筛字段时收起筛选](stories/domain/US-552-entity-list-row-format.md)：未通过 AC#6（1/6）

## 阻塞（0 条）

当前没有 YAML 显式标为 Blocked 的故事；不等于其他故事没有前置。

## 按 Epic 索引

### [核心 MVP 功能](epics/epic-001-core-mvp.md)

- ✅ [US-001 定义数据模型](stories/core/US-001-model-definition.md)
- ✅ [US-002 客户端代码生成](stories/core/US-002-client-generation.md)
- ✅ [US-003 数据查询](stories/core/US-003-data-query.md)
- ✅ [US-004 数据变更](stories/core/US-004-data-mutation.md)
- ✅ [US-005 关系映射](stories/core/US-005-relationship-mapping.md)
- ✅ [US-006 响应式查询](stories/core/US-006-reactive-queries.md)
- ✅ [US-007 变更追踪](stories/core/US-007-change-tracking.md)
- ✅ [US-008 事务支持](stories/core/US-008-transaction-support.md)
- ✅ [US-009 跨 Tab 数据同步](stories/core/US-009-cross-tab-sync.md)
- ✅ [US-010 树形数据结构](stories/core/US-010-tree-entity.md)
- ✅ [US-101 Angular 集成](stories/framework/US-101-angular-integration.md)
- ✅ [US-102 React 集成](stories/framework/US-102-react-integration.md)
- ✅ [US-103 Vue 集成](stories/framework/US-103-vue-integration.md)
- ✅ [US-201 SQLite 适配器](stories/adapter/US-201-sqlite-adapter.md)
- ✅ [US-202 PGlite 适配器](stories/adapter/US-202-pglite-adapter.md)
- ✅ [US-204 SQLite WASM 适配器（subframe / official）](stories/adapter/US-204-sqlite-wasm-adapter.md)
- ✅ [US-205 SQLiteAI 适配器（向量与 AI 能力）](stories/adapter/US-205-sqliteai-adapter.md)
- ✅ [US-501 Workspace 插件](stories/plugin/US-501-workspace-plugin.md)
- ✅ [US-502 Storage 插件](stories/plugin/US-502-storage-plugin.md)
- ✅ [US-503 图数据插件](stories/plugin/US-503-graph-data.md)

### [数据同步与协作](epics/epic-002-data-sync.md)

- ✅ [US-203 Supabase 远程适配器](stories/adapter/US-203-supabase-adapter.md)
- ✅ [US-301 版本控制](stories/collaboration/US-301-version-control.md)
- ✅ [US-302 撤销/重做](stories/collaboration/US-302-undo-redo.md)
- ✅ [US-803 本地字段级加密 MVP](stories/future/US-803-local-encryption.md)

### [UI 组件与开发者工具](epics/epic-003-ui-developer-tools.md)

- ✅ [US-402 代码编辑器组件](stories/ui/US-402-code-editor.md)
- ✅ [US-403 实体组件 Headless API 与可定制展示层](stories/ui/US-403-entity-components-headless.md)
- ✅ [US-902 DevTools 面板](stories/future/US-902-devtools-panel.md)
- ✅ [US-904 DevTools 原生本地存储调试](stories/future/US-904-devtools-native-storage-contract.md)
- ✅ [US-905 Tauri DevTools 调试窗口、transport 与原生存储集成](stories/future/US-905-tauri-native-devtools.md)
- ✅ [US-906 Electron 桌面端 DevTools 面板的开发者可用路径](stories/future/US-906-electron-devtools-developer-path.md)
- ✅ [US-908 DevTools 传输取消与桌面文件会话的两条已知缺陷](stories/future/US-908-devtools-transfer-session-defects.md)

### [未来功能](epics/epic-004-future-features.md)

- ✅ [US-020 将 QueryCache 接入统一 Repository](stories/core/US-020-querycache-repository.md)
- ✅ [US-021 QueryCache 远端适配器缺席时配置期 fail-fast](stories/core/US-021-querycache-adapter-fail-fast.md)
- ✅ [US-022 QueryCache 远端行的列契约与缺列诊断](stories/core/US-022-querycache-remote-row-contract.md)
- ✅ [US-023 QueryCache 远端变更的失效上报口与实时同步](stories/core/US-023-querycache-remote-invalidation.md)
- ✅ [US-024 PGlite 侧 QueryCache 远端行的列契约](stories/core/US-024-pglite-querycache-row-contract.md)
- ✅ [US-025 核心包子系统按插件边界外移](stories/core/US-025-core-plugin-extraction.md)
- ✅ [US-026 实例级实体同步配置覆盖](stories/core/US-026-instance-sync-override.md)
- ✅ [US-027 实体操作权限模型](stories/core/US-027-entity-permission-model.md)
- ✅ [US-028 可排序实体（普通实体手动排序）](stories/core/US-028-sortable-entity.md)
- ✅ [US-030 实体元数据层的声明式存储约束](stories/core/US-030-declarative-storage-constraints.md)
- ✅ [US-031 树形实体迁移到排序模块](stories/core/US-031-tree-sortable-migration.md)
- ✅ [US-032 跨 Tab 增量 UPDATE 的活查询刷新](stories/core/US-032-cross-tab-update-live-query.md)
- ✅ [US-037 全量推送按外键依赖排序：子实体声明在前时不再被拒并删掉本地行](stories/core/US-037-push-order-by-foreign-key.md)
- ✅ [US-038 双向一对一的实体能开同步：同步层按可空外键断环](stories/core/US-038-bidirectional-one-to-one-sync.md)
- ✅ [US-045 给已有实体加字段：旧库自动补列，补不了的在连接时报错](stories/core/US-045-add-columns-to-existing-tables.md)
- ⬜ [US-046 应用级写入规则：一处声明，单条、批量、界面写入同口径，和派生写入同一个事务](stories/core/US-046-app-write-rules.md)
- ✅ [US-104 rx-model 表单校验反馈与保存失败的展示（三端对称）](stories/framework/US-104-validation-feedback.md)
- ✅ [US-105 rx-model 表单字段错误提示与保存失败归因（三端对称）](stories/framework/US-105-form-field-error-feedback.md)
- ✅ [US-207 Electron 连接本地 SQLite 文件](stories/adapter/US-207-desktop-local-database.md)
- ✅ [US-208 Electron PGlite 数据目录与事务宿主](stories/adapter/US-208-electron-pglite-data-directory.md)
- ✅ [US-209 微信小程序 wa-sqlite 适配器](stories/adapter/US-209-miniprogram-adapter.md)
- ✅ [US-210 Tauri 连接应用作用域 SQLite 文件](stories/adapter/US-210-tauri-sqlite-local-database.md)
- ✅ [US-212 HTTP 远程适配器](stories/adapter/US-212-http-adapter.md)
- ✅ [US-213 HTTP 适配器 wire 级端到端集成测试（真实 node 后端）](stories/adapter/US-213-http-wire-integration-test.md)
- ✅ [US-214 HTTP 适配器浏览器端到端 demo（Angular 前端 + AiaoRX/PGlite 参考后端）](stories/adapter/US-214-http-browser-demo.md)
- ✅ [US-215 条件请求被静默停用时给出可观测信号](stories/adapter/US-215-conditional-request-silence.md)
- ✅ [US-216 参考后端以 AiaoRX 引擎实现：后端可初始化 AiaoRX、前后端共享 schema 与查询逻辑](stories/adapter/US-216-server-side-rx.md)
- ✅ [US-217 本地数据库一致性备份与恢复](stories/adapter/US-217-local-database-backup-restore.md)
- ✅ [US-218 Supabase 远端启用 RLS 时的推送完整性](stories/adapter/US-218-supabase-rls-push-integrity.md)
- 👀 [US-219 Taro 插件一行接入小程序 adapter 的构建配置](stories/adapter/US-219-taro-plugin.md)
- ✅ [US-220 Supabase 推送 UPDATE 的落库语义](stories/adapter/US-220-supabase-update-push-semantics.md)
- ✅ [US-221 OPFS 库在整页刷新后偶发打不开：上一个页面还占着同步访问句柄](stories/adapter/US-221-opfs-reload-access-handle-race.md)
- ✅ [US-223 Supabase 直写路径的 UPDATE 落库语义](stories/adapter/US-223-supabase-mutations-update-semantics.md)
- ✅ [US-224 Supabase 推送路径上级联删除的子行不写变更日志](stories/adapter/US-224-supabase-cascade-delete-change-log.md)
- ✅ [US-225 Supabase 日志同步只对已登录身份开放，非 main 分支按所有者写入](stories/adapter/US-225-supabase-sync-protocol-access-baseline.md)
- ✅ [US-226 Supabase 待拉数按记录计：一个事务一条](stories/adapter/US-226-supabase-pull-count-records.md)
- ✅ [US-227 dev-rx-supabase 关系数据的推拉同步演示与端到端验收](stories/adapter/US-227-supabase-relational-sync-demo.md)
- ✅ [US-228 多对多关联在 Supabase 上可同步：中间表按实体形状建表，关联行 id 由两端确定](stories/adapter/US-228-supabase-many-to-many-sync.md)
- ⬜ [US-251 小程序只支持微信：移除抖音与支付宝宿主](stories/adapter/US-251-miniprogram-wechat-only.md)
- ⬜ [US-252 默认推荐的浏览器适配器从 wa-sqlite 换成 sqlite-wasm](stories/adapter/US-252-default-adapter-sqlite-wasm.md)
- ⬜ [US-255 Electron 与 Tauri 桌面数据库支持全文搜索](stories/adapter/US-255-desktop-full-text-search.md)
- ✅ [US-504 Electron 本地文件存储](stories/plugin/US-504-electron-local-file-storage.md)
- ✅ [US-505 Tauri 本地文件存储](stories/plugin/US-505-tauri-local-file-storage.md)
- ✅ [US-506 website 插件文档补齐（history / sync / querycache）](stories/plugin/US-506-website-plugin-docs.md)
- ✅ [US-702 全文搜索](stories/future/US-702-full-text-search.md)
- ✅ [US-703 PGlite 全文搜索](stories/future/US-703-pglite-full-text-search.md)
- ✅ [US-909 会话录制回放与失败现场数据还原](stories/future/US-909-session-replay-debugging.md)
- ⬜ [US-910 数据国际化 / 本地化（多语言实体翻译）](stories/future/US-910-data-i18n.md)
- ✅ [US-911 客户端国际化 / 本地化（UI 文案与 locale 状态）](stories/future/US-911-client-i18n.md)

### [类型系统演进](epics/epic-005-type-system-evolution.md)

- ✅ [US-011 定义 bigint 与 binary 类型及公共 API 契约](stories/core/US-011-property-type-bigint-binary.md)
- ✅ [US-012 扩展字段语义与前端通信契约](stories/core/US-012-field-semantic-metadata.md)
- ✅ [US-018 生成器元数据序列化管线与 default 语义](stories/core/US-018-generator-default-serialization.md)
- ✅ [US-019 拒绝重复声明的 URL scheme](stories/core/US-019-url-scheme-duplicate-rejection.md)
- ⬜ [US-047 金额与日期有自己的类型，大整数与二进制能同步](stories/core/US-047-business-value-types.md)
- ✅ [US-206 本地适配器持久化与查询 bigint/binary](stories/adapter/US-206-bigint-binary-adapter.md)
- ✅ [US-303 bigint/binary change codec 与系统迁移](stories/collaboration/US-303-bigint-binary-change-codec.md)
- ✅ [US-804 加密字段支持 bigint/binary](stories/future/US-804-bigint-binary-encryption.md)
- ✅ [US-903 DevTools 展示 bigint/binary](stories/future/US-903-bigint-binary-devtools.md)

### [本地工作树与提交历史](epics/epic-006-working-tree-commits.md)

- ✅ [US-106 三端绑定包装分支命令：建分支、删分支、对比分支与分支列表](stories/framework/US-106-tri-framework-branch-hooks.md)
- ✅ [US-222 删分支之后按活查询列分支的地方不刷新：`log: false` 的实体删行派不出本地事件](stories/adapter/US-222-unlogged-entity-delete-live-query.md)
- ✅ [US-241 sqlite-wasm 主线程 + IndexedDB 上同一个库的多条连接争写锁时等待或串行，不以 database is locked 失败](stories/adapter/US-241-sqlite-wasm-cross-connection-write-wait.md)
- ✅ [US-249 sqlite-wasm 主线程 + IndexedDB 的锁等待超时之后，迟到的锁当场放掉，没拿到访问锁按忙处理](stories/adapter/US-249-idb-lock-late-grant.md)
- ⬜ [US-253 PGlite 与 SQLite 的分支、合并与撤销共用一套用例](stories/adapter/US-253-shared-branch-switch-suite.md)
- ✅ [US-305 提交图与 HEAD 持久化](stories/collaboration/US-305-commit-graph-head.md)
- ✅ [US-306 工作树与提交操作](stories/collaboration/US-306-working-tree-commits.md)
- ✅ [US-307 历史恢复会话](stories/collaboration/US-307-restore-session.md)
- ✅ [US-308 分支隔离与跨 realm 冲突检测](stories/collaboration/US-308-branch-isolation-conflict.md)
- ✅ [US-311 不写变更日志的实体与插件系统表退出草稿缓存与版本化域](stories/collaboration/US-311-unlogged-entities-scope.md)
- ✅ [US-312 不切换分支就对比两条分支、预览一次合并（含覆盖标注）](stories/collaboration/US-312-branch-compare-merge-preview.md)
- ✅ [US-313 只读检出位：不切换分支就打开另一条分支或一个可达提交的完整数据](stories/collaboration/US-313-read-only-checkout.md)
- ✅ [US-314 可写检出位与从提交建分支：对齐 GitHub Desktop 3.6 的 worktree](stories/collaboration/US-314-writable-worktrees.md)
- ✅ [US-315 撤销子分支已继承的变更之后，切回父分支写错数据](stories/collaboration/US-315-undo-inherited-change-switch-corruption.md)
- ✅ [US-323 切换分支进行中发起的写入不静默丢失、不串到别的分支](stories/collaboration/US-323-switch-branch-writes-never-lost.md)
- ✅ [US-324 超限拆分：工作树的净变更超过单个提交的上限时，整棵工作树按序拆成几个提交](stories/collaboration/US-324-oversized-working-tree-split-commits.md)
- ✅ [US-325 多标签页共用主检出位的浏览器级证据：sqlite-wasm 主线程 + IndexedDB 上一方切分支、另一方持续保存](stories/collaboration/US-325-multi-tab-main-checkout-browser-evidence.md)
- ⬜ [US-326 启用提交能力的库与全文搜索、派生索引插件的组合验收：切分支、导入、放弃、恢复之后搜索结果跟随当前分支](stories/collaboration/US-326-working-tree-search-index-acceptance.md)
- ✅ [US-330 工作树变更流与全部分支的汇总：未提交条数随写入更新，一次读出各分支的头、未提交条数与领先落后](stories/collaboration/US-330-working-tree-change-stream-branch-summary.md)
- ✅ [US-332 拉取不再切到主干镜像：远端提交导入到非激活分支，拉取全程不切换](stories/collaboration/US-332-import-into-inactive-branch-or-branch-write-guard.md)
- ✅ [US-333 写入前置条件：普通写入口带预期分支与记录基线，落库的同一事务里核对](stories/collaboration/US-333-write-preconditions-expected-branch-record-baseline.md)
- ⬜ [US-348 提交、恢复与切换分支不再每次重查整段历史](stories/collaboration/US-348-commit-graph-verified-watermark.md)
- ⬜ [US-608 补齐工作树与提交历史的发布门禁证据](stories/tooling/US-608-commit-release-gates-evidence.md)

### [公开 API 门禁](epics/epic-007-public-api-gates.md)

- ✅ [US-601 子路径入口纳入 API 表面基线](stories/tooling/US-601-subpath-api-surface-baseline.md)
- ✅ [US-602 发布产物面向 AI 的可理解性](stories/tooling/US-602-ai-comprehensible-artifacts.md)
- ✅ [US-603 手工发布入口的提交与校验结果一致性](stories/tooling/US-603-manual-release-preflight.md)
- ✅ [US-604 站点全文按包分片](stories/tooling/US-604-llms-api-shards.md)
- 🚧 [US-606 发版前所有使用方升级到候选版并测试通过](stories/tooling/US-606-downstream-verified-before-release.md)
- 🚧 [US-607 用 GitHub Actions 发布 npm 包](stories/tooling/US-607-publish-from-github-actions.md)

### [生命周期作用域](epics/epic-008-lifecycle-scope.md)

- ✅ [US-013 LifecycleScope 生命周期作用域原语](stories/core/US-013-lifecycle-scope-primitive.md)
- ✅ [US-014 插件作用域契约](stories/core/US-014-plugin-scope-contract.md)
- ✅ [US-015 插件依赖声明与按需装卸](stories/core/US-015-plugin-inject-dependency.md)

### [模型驱动后台管理框架](epics/epic-010-model-driven-admin-framework.md)

- ✅ [US-526 模型驱动数据工作台：预置 schema 的录入 / 编辑 / 筛选闭环](stories/domain/US-526-admin-workbench.md)
- ✅ [US-527 工作台备份恢复闭环：失败语义与数据保留](stories/domain/US-527-admin-backup-restore.md)
- ✅ [US-528 独立消费接入示例与接入成本记录](stories/domain/US-528-admin-consumer-example.md)
- ✅ [US-529 实体列表视图配置：字段显隐、多字段排序与分组](stories/domain/US-529-entity-list-view-settings.md)
- ✅ [US-530 后台外壳偏好中心：声明式 schema 驱动的偏好抽屉与外观设置](stories/domain/US-530-admin-shell-preferences-appearance.md)
- ✅ [US-531 后台外壳布局：三种布局模式、侧栏图标轨、移动端抽屉与页签栏](stories/domain/US-531-admin-shell-layout-tabbar.md)
- ✅ [US-532 后台外壳快捷键、命令面板与扩展偏好项](stories/domain/US-532-admin-shell-shortcuts-palette-extensions.md)
- ✅ [US-533 后台外壳顶栏部件、锁屏与通用设置：语言、时区、水印、版权页脚](stories/domain/US-533-admin-shell-widgets-lock-general.md)
- ✅ [US-542 EntityList 外部只读入参、撤销开关与行装饰位：三端由宿主页面关掉写入口与撤销、给行加标记](stories/domain/US-542-entity-list-external-readonly-undo-row-decoration.md)
- ⬜ [US-543 AdminLayout 顶栏在弹性占位之前的扩展位：位置标识与面包屑同侧常驻](stories/domain/US-543-admin-layout-header-leading-slot.md)
- ⬜ [US-544 外壳右侧面板插槽：宽屏是一栏，窄屏是带遮罩的抽屉](stories/domain/US-544-admin-shell-right-panel-slot.md)
- ✅ [US-545 AdminLayout 底部状态栏插槽：所有布局下常驻的位置与状态信息](stories/domain/US-545-admin-layout-status-bar-slot.md)
- ✅ [US-546 EntityList 行内操作的键盘入口：只用键盘定位记录、打开详情、删除，焦点回到原来那一行](stories/domain/US-546-entity-list-row-actions-keyboard.md)
- ✅ [US-547 实体表单的写入冲突：保存被拒时保留输入，按字段并排给出原值、当前值与我的修改](stories/domain/US-547-entity-form-write-conflict.md)
- ✅ [US-548 实体表单、查询构造器与表格编辑器的输入控件换成 ui-sdk：日期、时间、数字、颜色](stories/domain/US-548-model-inputs-ui-sdk.md)
- ✅ [US-549 三端 Admin 外壳的菜单、锁屏、命令面板、偏好抽屉与设置控件换成 ui-sdk](stories/domain/US-549-admin-shell-ui-sdk.md)
- ✅ [US-550 三端 EntityList 接入独立数据库的模型数据源](stories/domain/US-550-entity-list-data-source.md)
- 👀 [US-551 三端 EntityList 的数据源支持服务端查询与分页](stories/domain/US-551-entity-list-remote-source.md)
- 👀 [US-552 三端 EntityList 的数据源按整行格式化、指定列对齐，没有可筛字段时收起筛选](stories/domain/US-552-entity-list-row-format.md)

### [任务看板领域模型](epics/epic-011-task-board-domain-model.md)

单人版 US-534～US-540 已全部交付；团队版 US-541 在 [roadmap 立项池](roadmap.md#立项池待-owner-决策未进任何批次)。

- ✅ [US-534 看板领域模型骨架：Board / Column / Task 与按列排序域](stories/domain/US-534-board-column-task-skeleton.md)
- ✅ [US-535 跨列移动与本列排序的领域语义](stories/domain/US-535-cross-column-move-ordering.md)
- ✅ [US-536 任务详情与编辑：标签、截止日与撤销重做](stories/domain/US-536-task-detail-editing.md)
- ✅ [US-537 重开恢复与备份导出](stories/domain/US-537-board-backup-restore.md)
- ✅ [US-538 看板任务搜索：FTS 接线](stories/domain/US-538-board-task-search.md)
- ✅ [US-539 三框架看板视图与交互](stories/domain/US-539-board-tri-framework-ui.md)
- ✅ [US-540 看板端到端 demo：一份数据集走完全域](stories/domain/US-540-board-end-to-end-demo.md)
- ⬜ [US-541 团队版看板：Supabase 同步与身份](stories/domain/US-541-board-team-sync.md)

### [P2P 会话与局域网协作](epics/epic-012-p2p-lan-collaboration.md)

四条都在 [roadmap 立项池](roadmap.md#立项池待-owner-决策未进任何批次)，共同前置 US-708 会话层已交付；owner 已定先做 US-709，排序不等于解锁。

- ⬜ [US-709 整库克隆：从局域网里自己的另一台设备克隆数据库](stories/future/US-709-p2p-database-clone.md)
- ⬜ [US-710 实时信号：在线状态、编辑标记与变更提示](stories/future/US-710-p2p-live-signals.md)
- ⬜ [US-711 远程 DevTools：经 P2P 会话检查另一台设备上的库](stories/future/US-711-p2p-remote-devtools.md)
- ⬜ [US-712 局域网枢纽：一台设备充当远端](stories/future/US-712-p2p-lan-hub.md)

### [局域网 P2P 大文件共享](epics/epic-013-p2p-file-share.md)

浏览器半边已在参考应用 `apps/dev-rx-p2p` 上全部验收（认证宿主是 Supabase + Cloudflare，见 US-704「开工前置」）；要桌面宿主才能验的承诺集中在 US-714，Epic 等它关闭。当前排期见 [roadmap](roadmap.md#下一步已准入按顺序)。

- ✅ [US-704 文件清单与 P2P 发现](stories/future/US-704-p2p-manifest-discovery.md)
- ✅ [US-705 P2P 字节传输](stories/future/US-705-p2p-byte-transfer.md)
- ✅ [US-706 服务器兜底与认证](stories/future/US-706-p2p-fallback-auth.md)
- ✅ [US-707 P2P 参考应用与浏览器双设备 e2e](stories/future/US-707-p2p-cross-runtime-e2e.md)
- ✅ [US-708 P2P 会话层：一对设备一条会话、多协议复用](stories/future/US-708-p2p-peer-session.md)
- ✅ [US-713 P2P demo 管理后台：管理员总览并处置账号与服务](stories/future/US-713-p2p-admin-console.md)
- ⬜ [US-714 P2P 桌面宿主：Electron 与 Tauri 经局域网发现与 TLS TCP 互传，断外网时照样可用](stories/future/US-714-p2p-desktop-hosts.md)

### [提交图远端交换与草稿回写](epics/epic-014-commit-graph-remote-exchange.md)

- ✅ [US-319 导入远端提交：保留提交身份并快进分支头](stories/collaboration/US-319-remote-commit-import.md)
- ✅ [US-320 放弃与恢复回写业务表](stories/collaboration/US-320-discard-restore-projection.md)
- ✅ [US-329 导入支持已知浅边界：首次载入只取最近一段历史，不必下载主干全部提交](stories/collaboration/US-329-import-known-shallow-boundary.md)

### [按身份授权的同步与本机数据隔离](epics/epic-015-identity-scoped-sync.md)

US-237 / US-039 / US-238 是 2026-11-28 owner 定方向「连 Supabase 走平台标准逻辑」之后补的连接层缺口，Admin 是它们的第一个三端业务验收，已全部交付。US-040（恢复时核对身份绑定）是 Admin 的 ADMIN-US-222 验收时发现的缺口，已交付。US-043 / US-244 是 Supabase 日志同步的请求优化，在 [roadmap 立项池](roadmap.md#立项池待-owner-决策未进任何批次)；基线是 Admin 购物车集成用例的请求预算（ADMIN-US-288 AC#8），购物车这条路径已由 US-044、US-245、US-247 降到每轮 1 次，剩下不走批读的多分区拉取。

- ✅ [US-029 按作用域的成员写权限：实体声明作用域与所需权限，本地写入口快速拒绝，三端按行显隐入口](stories/core/US-029-rbac-owner-role-permission.md)
- ✅ [US-033 按授权分区同步（只读）：分区决定能读什么，实体同步规则决定同步哪些](stories/core/US-033-identity-scoped-read-sync.md)
- ✅ [US-034 分区实体的本地写入：本地增删改可撤销/重做，推送后锁定](stories/core/US-034-bucketed-entity-local-writes.md)
- ✅ [US-035 每个身份一个本地库：打开时核对身份，换账号不混数据](stories/core/US-035-identity-bound-local-database.md)
- ✅ [US-036 规则之外的公开数据：在线浏览走只读浏览实体，不进同步子集](stories/core/US-036-browse-public-data-outside-sync-rule.md)
- ✅ [US-039 整库一个作用域：库里每一行都属于同一个团队时，实体不带作用域列也能按授权快照判定写入、三端按权限显隐](stories/core/US-039-instance-access-scope.md)
- ✅ [US-040 恢复归档时核对身份绑定：别的身份的备份恢复不进当前身份的库，没有绑定的旧备份照常恢复](stories/core/US-040-restore-identity-binding.md)
- ✅ [US-041 授权快照的取得时间不借用 updatedAt：刷新改写那一行之后读回的仍是取得时间，交错的刷新按开始的先后定胜负](stories/core/US-041-grant-snapshot-taken-time.md)
- ✅ [US-042 从此设备移除此账户数据：dropStorage 登记为受支持的移除入口，按身份移除本机的全部库](stories/core/US-042-remove-account-data-from-device.md)
- ⬜ [US-043 按实体限定拉取的分区：购物车、个人订单只拉本人分区，公开商品只拉公开分区](stories/core/US-043-entity-scoped-bucket-pull.md)
- ✅ [US-044 推送请求带回对账读取：写入与推后那次读取在同一个事务里，推后拉取不再单独请求，撤权清理照样清干净](stories/core/US-044-skip-reconcile-pull-after-push.md)
- ✅ [US-229 Supabase 远端变更历史：每次业务写入记完整前后快照，只对能编辑的成员开放](stories/adapter/US-229-supabase-change-history.md)
- ✅ [US-234 Supabase 租户内成员权限：管理员能改、员工只能看，dev-rx-supabase 完整演示](stories/adapter/US-234-supabase-tenant-member-permissions.md)
- ✅ [US-237 Supabase 会话层：一个客户端负责登录、会话恢复、离线身份与按身份换库，应用不再各写一套](stories/adapter/US-237-supabase-session-layer.md)
- ✅ [US-238 Supabase 适配器只接身份与授权：不走日志同步的库不订阅变更频道、不探日志表，服务端只需授权函数](stories/adapter/US-238-supabase-adapter-identity-grants-only.md)
- ⬜ [US-240 换号不整页刷新：三端绑定支持把注入的 AiaoRX 实例换成另一个身份的库](stories/framework/US-240-swap-rx-instance-on-identity-change.md)
- ✅ [US-242 按库读取本机存储占用：「此设备上的数据」能列出每个库各占多少](stories/adapter/US-242-per-database-storage-usage.md)
- ✅ [US-243 不建库判断本机库是否存在、有无内容](stories/adapter/US-243-local-database-exists-without-creating.md)
- ⬜ [US-244 合并 Supabase 日志同步重复的元数据往返：先在客户端去掉多余的问询，再让拉取与写入带回远端标识](stories/adapter/US-244-supabase-sync-metadata-round-trips.md)
- ✅ [US-245 Supabase 日志同步的远端身份核对并进请求：批读与写入在请求里核对，入口与回执落库前不再单独问 rx_backend_id](stories/adapter/US-245-supabase-backend-check-in-request.md)
- ✅ [US-246 订阅之后的待拉校验由订阅之后的整库批读结清：批读等实时订阅有了结局再发，覆盖了就不再统计](stories/adapter/US-246-subscription-check-settled-by-exchange.md)
- ✅ [US-247 条件写入代替推前读取：远端在本机游标之后有别的客户端的改动时一行不写、交回那一段，本机裁决之后再推](stories/adapter/US-247-conditional-push-replaces-pre-pull.md)
- ✅ [US-248 公开目录按版本共享快照：访客先看版本清单，本机已是最新就不发请求，第一次打开取能被 CDN 缓存的快照](stories/adapter/US-248-public-snapshot-by-version.md)
- 🚧 [US-250 推送日志由服务端按真正落库的行产生](stories/adapter/US-250-server-written-change-log.md)

### [本机修改工作台：推送、拉取、撤销与历史的统一交互](epics/epic-016-local-change-workbench.md)

- ✅ [US-230 dev-rx-supabase 顶栏统一推送与拉取：页面登记要哪些按钮，待拉数准确，推之前看得见会推什么](stories/adapter/US-230-supabase-header-sync.md)
- ✅ [US-231 dev-rx-supabase 三页交互统一：撤销、重做与操作历史同一位置、作用域写在控件上](stories/adapter/US-231-supabase-unified-undo-history.md)
- ✅ [US-232 dev-rx-supabase 商品「模拟服务端变更」收进右侧抽屉：主界面先看本机数据，需要时再打开](stories/adapter/US-232-supabase-catalog-server-drawer.md)
- ✅ [US-233 Supabase 待拉数与能拉的对不上：刷新后把自己推的算进去，分区按变更号差计](stories/adapter/US-233-supabase-pullable-count-accuracy.md)
- ✅ [US-235 dev-rx-supabase 订单页一个窗口就能测：页面上写明怎么测，远端数据看得见，没推的行标出来](stories/adapter/US-235-supabase-orders-testability.md)
- ✅ [US-236 Supabase 同步状态一轮问完：打开页面不再为每个仓库各发三个请求，频道订阅上只重算一次](stories/adapter/US-236-supabase-sync-status-batching.md)
- ✅ [US-316 撤销/重做的多仓库作用域：几个实体合起来撤，跨它们的事务整条撤](stories/collaboration/US-316-multi-repository-history-scope.md)
- ✅ [US-317 待推送清单：与待推数同一口径的历史项流](stories/collaboration/US-317-pushable-histories.md)
- ✅ [US-318 本地外键级联删除与源删除记进同一个事务：一次撤销整组恢复，互相引用的也撤得回来](stories/collaboration/US-318-cascade-delete-one-transaction.md)

### [仅经 PR 的团队数据：Supabase 上的提交图交换、数据 PR 与团队协作](epics/epic-017-pr-only-team-data.md)

全部交付，Epic 已关闭。首个使用方是 Admin，它已改用平台包（[ADMIN-US-290](../rx-admin-template/requirements/stories/collaboration/ADMIN-US-290-collaboration-on-platform-team.md)）；包随 `0.0.31` 首发到 npm，见[发布计划](release-plan.md#已发布0031-新包首发)。

- ✅ [US-239 Supabase 团队成员、邀请与协作实时：邀请绑定已验证邮箱、撤权即时生效、私有频道的业务通知与在线成员](stories/adapter/US-239-supabase-team-membership-realtime.md)
- ✅ [US-321 Supabase 上的提交图远端交换：服务端存提交与引用，按预期头上传、分页下载，跨设备保留提交身份](stories/collaboration/US-321-supabase-commit-exchange.md)
- ✅ [US-322 仅经 PR 写入：实体声明写入模式，共享数据只能经绑定候选的审核与原子合并改变](stories/collaboration/US-322-pr-only-write-mode.md)
- ✅ [US-334 团队协作服务端的事务内扩展点：应用的检查、合并阻塞与副作用在平台的同一个事务里生效](stories/collaboration/US-334-team-server-extension-seam.md)
- ✅ [US-335 团队授权快照拆成两部分：成员表与作用域照装，默认授权函数可以不装，应用独占 rx_caller_grants()](stories/collaboration/US-335-team-grants-split-app-owned.md)
- ✅ [US-336 团队工作台可选压缩合并：主干只写单父版本，下载按主干序号分页，客户端落地单父的合并](stories/collaboration/US-336-team-squash-merge-trunk-paging.md)
- ✅ [US-337 合并规则的审批阶段带前置：阶段按 after 并行，所需人数上限 100，指定审核人须持有 review](stories/collaboration/US-337-team-policy-stage-prerequisites.md)
- ✅ [US-338 数据 PR 的组合命令：一步送审、一键合并、批准并合并与自动合并都在一个事务里，全有或全无](stories/collaboration/US-338-team-composite-commands-auto-merge.md)
- ✅ [US-339 数据 PR 的预览生命周期：审核者刷新过期预览、审核中推送当场重算、关闭后仍可撤销阻塞、描述与草稿、改指来源与记录数上限](stories/collaboration/US-339-team-pull-preview-lifecycle.md)
- ✅ [US-340 团队 schema 由部署登记：部署身份的幂等登记、可关掉的成员会话登记、导出的预演与可扩展的记录检查](stories/collaboration/US-340-team-schema-deploy-registration-checks.md)
- ✅ [US-341 团队成员规则可配：最后一名管理员须保留的权限、邀请可授予的权限组合，以及给 manage 成员的邀请列表](stories/collaboration/US-341-team-member-rules-invitation-list.md)
- ✅ [US-342 团队协作的只读查询：按操作 ID 查回执、分页筛选的 PR 列表与审核收件箱、候选的结果与旧候选、给 manage 成员的审计](stories/collaboration/US-342-team-read-receipts-pull-pages-audit.md)
- ✅ [US-343 团队实时补齐：上传之后广播、在线信息可由应用扩展、扩展角色可发事件、撤权事件写明是否失去 read](stories/collaboration/US-343-team-realtime-upload-broadcast-presence.md)

### [服务端公共包（open-core 上游）](epics/epic-018-server-public-packages.md)

- ⬜ [US-912 信令服务抽包：@aiao/rx-signaling](stories/future/US-912-rx-signaling-package.md)
- ✅ [US-913 Supabase JWT 本地验签包：@aiao/supabase-jwt](stories/future/US-913-supabase-jwt-package.md)
- ✅ [US-914 脱敏错误上报包：@aiao/error-reporting](stories/future/US-914-error-reporting-package.md)
- ✅ [US-915 Supabase SQL 模板包：@aiao/supabase-sql](stories/future/US-915-supabase-sql-templates-package.md)
- ✅ [US-916 Supabase 开发配套包：@aiao/supabase-dev](stories/future/US-916-supabase-dev-package.md)
- ⬜ [US-917 行级写策略：SQL 模板加行为核对，确认服务端与实体声明一致](stories/future/US-917-row-write-policy-template.md)

### [协作包独立交付](epics/epic-019-collaboration-package-delivery.md)

- 🚧 [US-344 协作包的安装支持应用自己的迁移，不再认识商城](stories/collaboration/US-344-application-migrations-in-collaboration-install.md)
- 🚧 [US-345 协作包交付测试入口、全栈环境命令与 Edge 函数](stories/collaboration/US-345-collaboration-package-test-and-deploy-delivery.md)
- ⬜ [US-349 协作包分清服务端、客户端数据与界面的边界](stories/collaboration/US-349-collaboration-package-boundaries.md)
- 🚧 [US-605 Admin 模板搬走之后本仓库的检查与清理](stories/tooling/US-605-monorepo-after-admin-template-split.md)

### [同步数据长期可靠](epics/epic-020-sync-reliability.md)

- ⬜ [US-254 同步协议写成规范，配一套远端适配器都要过的用例](stories/adapter/US-254-sync-protocol-spec-and-conformance.md)
- ⬜ [US-346 同步冲突存得下来，由用户逐条裁决](stories/collaboration/US-346-pending-conflicts-manual-resolution.md)
- ⬜ [US-347 变更日志与历史能清理，不再只增不减](stories/collaboration/US-347-change-log-and-history-cleanup.md)
- ⬜ [US-918 加密字段也能同步，换设备之后解得开](stories/future/US-918-field-encryption-with-sync.md)

## 前置阻塞（不体现在 Blocked 计数里）

- US-910留在立项池，不因Backlog状态自动获得开工授权。US-603 已获授权并进入本轮执行。
- 成员权限（批次 11）：US-029 阶段 C 以 US-234 阶段 A 为前置；US-234 的演示部分排在 epic-016 的页面骨架（US-230 阶段 A、US-231 阶段 A、US-232）之后。
- P2P（epic-013）只剩 US-714：要 Electron 与 Tauri 宿主，协议层的内存测试与浏览器半边的证据都不替代它的验收。
- epic-012（US-709 / US-710 / US-711 / US-712）价值待证，留在立项池，以 US-708 会话层为共同前置。
- US-910/911的最小能力验证、US-219的真实宿主证据、US-528的仓外消费均不能由源码单测替代。
- Epic关闭还须满足其当前承诺目标和实际发布验收，不能只看所属故事的Done数量。
