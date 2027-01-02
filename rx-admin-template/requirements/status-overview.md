# Admin 产品状态总览

故事 YAML `status` 是唯一真相源；本页只做派生索引。`Done` 在实现 PR 内按 AC 证据直接标；停在 `In Review` 的故事要么自己还有未 ✅ 的 AC，要么硬依赖尚未 `Done`。部署与真实邮件相关的验收按 [D-12](decisions.md#d-12验收环境用本地自托管-supabase) 在本地自托管 Supabase 上完成；上线复验按 [D-39](decisions.md#d-39上线复验改为在本地预演栈上验证admin-us-270) 也在预演栈上完成（ADMIN-US-270），只有托管环境才有的事项留在部署手册第 10 节，不是任何故事的关闭条件。

## 状态汇总

总数按 `stories/` 中的故事统计。已归档的首发前升级故事见 [D-31](decisions.md#d-31首发无需旧版本升级)，撤回的五条受阻故事（ADMIN-US-244、260、261、266、271）见 [D-38](decisions.md#d-38撤回受阻的五条故事并归档)。

| 状态           | 数量 |
| -------------- | ---: |
| ✅ Done        |   91 |
| 🚧 In Progress |    2 |
| 👀 In Review   |    0 |
| 📝 Backlog     |    0 |
| 🚫 Blocked     |    0 |
| **合计**       |   93 |

## 进行中（2 条）

- [ADMIN-US-005 模板在自己的仓库里构建、测试与部署](stories/platform/ADMIN-US-005-standalone-repository.md)（✅ 1 / ⚠️ 2 / ⬜ 7）：越界检查已交付，两道需求检查除核对链接外不再读 aiao 的文件，独立安装检查跑得通 lint、类型检查、构建与单测；差其中的集成与全栈用例、整体预演、建仓与切换，前置 ADMIN-US-293 在进行中
- [ADMIN-US-293 商城的服务端归模板](stories/collaboration/ADMIN-US-293-shop-server-in-template.md)（✅ 1 / ⚠️ 3 / ⬜ 2）：目录服务、迁移、夹具、集成用例与基准都在模板自己的 `packages/shop-server`，协作包不留副本；差 CI 上的集成用例、部署与回滚、误授权演练，以及三端全栈

## 待评审（0 条）

## 按 Epic 索引

### ADMIN-EPIC-001 应用模板孵化

- ✅ [ADMIN-US-001 应用需求管理与结构门禁](stories/platform/ADMIN-US-001-application-requirements.md)
- ✅ [ADMIN-US-002 应用标识与存储配置](stories/platform/ADMIN-US-002-application-configuration.md)
- ✅ [ADMIN-US-003 完整客户端国际化接入](stories/platform/ADMIN-US-003-client-i18n.md)
- ✅ [ADMIN-US-004 三端共用产品根需求与统一门禁](stories/platform/ADMIN-US-004-product-requirements.md)
- ✅ [ADMIN-US-101 示例实体替换与元数据贯通](stories/domain/ADMIN-US-101-replace-sample-domain.md)
- ✅ [ADMIN-US-102 自定义页面与导航扩展路径](stories/domain/ADMIN-US-102-custom-pages-navigation.md)

### ADMIN-EPIC-002 认证与团队工作区

- ✅ [ADMIN-US-201 Supabase 邮箱验证码登录与会话恢复](stories/collaboration/ADMIN-US-201-supabase-email-otp-session.md)
- ✅ [ADMIN-US-202 团队邀请、成员与工作区选择](stories/collaboration/ADMIN-US-202-team-membership-workspace.md)
- ✅ [ADMIN-US-203 团队操作权限与服务端隔离](stories/collaboration/ADMIN-US-203-permission-server-isolation.md)
- ✅ [ADMIN-US-204 本地数据上下文隔离与显式导入](stories/collaboration/ADMIN-US-204-local-context-explicit-import.md)
- ✅ [ADMIN-US-205 任务草稿与连续编辑](stories/collaboration/ADMIN-US-205-task-draft-continuous-editing.md)
- ✅ [ADMIN-US-206 草稿云同步、跨设备续作与离线恢复](stories/collaboration/ADMIN-US-206-draft-sync-offline-recovery.md)

### ADMIN-EPIC-003 数据变更中心与合并治理

- ✅ [ADMIN-US-207 数据变更 PR 创建与生命周期](stories/collaboration/ADMIN-US-207-data-pr-lifecycle.md)
- ✅ [ADMIN-US-208 数据 PR 讨论、评论与变更定位](stories/collaboration/ADMIN-US-208-data-pr-discussion-comments.md)
- ✅ [ADMIN-US-209 数据 PR 审核、批准与要求修改](stories/collaboration/ADMIN-US-209-review-approval.md)
- ✅ [ADMIN-US-210 数据差异展示与合并前检查](stories/collaboration/ADMIN-US-210-diff-checks.md)
- ✅ [ADMIN-US-211 三方冲突检测与合并预览](stories/collaboration/ADMIN-US-211-three-way-conflict-preview.md)
- ✅ [ADMIN-US-212 有权限合并与原子提交](stories/collaboration/ADMIN-US-212-authorized-atomic-merge.md)
- ✅ [ADMIN-US-213 提交历史、合并审计与版本恢复草稿](stories/collaboration/ADMIN-US-213-history-audit-restore.md)
- ✅ [ADMIN-US-214 评论通知与增强讨论协作](stories/collaboration/ADMIN-US-214-comment-notifications.md)
- ✅ [ADMIN-US-215 在线成员与当前查看状态](stories/collaboration/ADMIN-US-215-presence.md)
- ✅ [ADMIN-US-216 多级审批与可配置合并规则](stories/collaboration/ADMIN-US-216-multi-level-approval.md)

### ADMIN-EPIC-004 协作后端收敛、部署与运维

- ✅ [ADMIN-US-218 差量提交与有界命令成本](stories/collaboration/ADMIN-US-218-delta-commits-bounded-cost.md)
- ✅ [ADMIN-US-219 协作读取、实时与身份校验改用 Supabase 原生能力](stories/collaboration/ADMIN-US-219-supabase-native-read-realtime.md)
- ✅ [ADMIN-US-220 协作服务只部署 Supabase 即可运行](stories/collaboration/ADMIN-US-220-supabase-only-deployment.md)
- ✅ [ADMIN-US-217 协作服务生产部署与运维闭环](stories/collaboration/ADMIN-US-217-production-deployment-operations.md)
- ✅ [ADMIN-US-221 团队任务草稿落在 AiaoRX 工作树](stories/collaboration/ADMIN-US-221-task-drafts-on-working-tree.md)
- ✅ [ADMIN-US-270 上线复验：在本地预演栈上核对配置、发布、邮件、监控、回滚与备份](stories/collaboration/ADMIN-US-270-hosted-supabase-reverification.md)
- ✅ [ADMIN-US-279 只读投影结构上只读：误授权之后登录账号也改不了成员与审核数据](stories/collaboration/ADMIN-US-279-read-only-projection-views.md)
- ✅ [ADMIN-US-280 读策略与授权函数同口径：邮箱未验证的成员读不到工作台数据](stories/collaboration/ADMIN-US-280-read-policy-matches-grants.md)
- ✅ [ADMIN-US-290 协作包改用平台的团队协作能力：删掉上移的引擎、命令入口与迁移](stories/collaboration/ADMIN-US-290-collaboration-on-platform-team.md)
- ✅ [ADMIN-US-291 协作包以文件装进别的仓库，与已有业务共用一个数据库](stories/collaboration/ADMIN-US-291-collaboration-in-other-repositories.md)

### ADMIN-EPIC-005 Supabase 接入标准化

- ✅ [ADMIN-US-222 本机库按账号隔离：工作台库与团队库按身份命名并绑定](stories/collaboration/ADMIN-US-222-identity-bound-local-databases.md)
- ✅ [ADMIN-US-223 全局会话改用平台 Supabase 会话层](stories/collaboration/ADMIN-US-223-platform-supabase-session.md)
- ✅ [ADMIN-US-224 团队库接入标准 Supabase 适配器：身份核对、成员授权快照与按权限显隐](stories/collaboration/ADMIN-US-224-team-database-standard-grants.md)

### ADMIN-EPIC-006 显式同步与外壳同步工作台

- ✅ [ADMIN-US-225 三端全栈验收基座、角色预置账号与冲突基线用例](stories/collaboration/ADMIN-US-225-fullstack-acceptance-base-evidence-continuity.md)
- ✅ [ADMIN-US-269 旧 AC 连续性对照表与证据入口校验](stories/collaboration/ADMIN-US-269-ac-continuity-table-evidence-check.md)
- ✅ [ADMIN-US-226 阶段 0 技术验证与平台缺口立项](stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md)
- ✅ [ADMIN-US-227 同步工作台内核、三端同名绑定与顶栏同步组](stories/collaboration/ADMIN-US-227-sync-workbench-kernel-bindings-header.md)
- ✅ [ADMIN-US-228 术语一次切换与协作用例迁移](stories/collaboration/ADMIN-US-228-terminology-switch-e2e-migration.md)
- ✅ [ADMIN-US-229 顶栏显式推送](stories/collaboration/ADMIN-US-229-explicit-push.md)
- ✅ [ADMIN-US-230 顶栏显式拉取：主干落地并立即可见](stories/collaboration/ADMIN-US-230-explicit-pull-visible.md)
- ✅ [ADMIN-US-231 我的修改：未推送的记录、待拉取的版本与需要处理](stories/collaboration/ADMIN-US-231-sync-center.md)
- ✅ [ADMIN-US-232 需要处理：分叉、结果不确定与会话过期](stories/collaboration/ADMIN-US-232-needs-attention-divergence-uncertain-session.md)
- ✅ [ADMIN-US-233 权限变化的即时反馈](stories/collaboration/ADMIN-US-233-permission-change-feedback.md)
- ✅ [ADMIN-US-234 只在此设备的内容：退出拦截、导出与移除](stories/collaboration/ADMIN-US-234-device-only-content-protection.md)
- ✅ [ADMIN-US-235 合并之后的本机落地](stories/collaboration/ADMIN-US-235-after-merge-local-landing.md)
- ✅ [ADMIN-US-236 本机副本自检与修复](stories/collaboration/ADMIN-US-236-local-copy-self-check-repair.md)

### ADMIN-EPIC-007 工作台与按角色显隐

- ✅ [ADMIN-US-237 进入共享工作台、路由与上下文恢复](stories/collaboration/ADMIN-US-237-space-switcher-routes-restore.md)
- ✅ [ADMIN-US-238 工作台的实体页](stories/collaboration/ADMIN-US-238-team-space-entity-pages.md)
- ✅ [ADMIN-US-239 首次载入、离线浏览与从本机数据导入](stories/collaboration/ADMIN-US-239-first-load-offline-import-local.md)
- ✅ [ADMIN-US-240 首次使用引导与空态](stories/collaboration/ADMIN-US-240-first-use-guidance-empty-states.md)
- ✅ [ADMIN-US-241 角色预设与成员管理](stories/collaboration/ADMIN-US-241-role-presets-member-management.md)
- ✅ [ADMIN-US-242 按角色显隐：菜单、路由、顶栏与页面入口同一口径](stories/collaboration/ADMIN-US-242-role-based-visibility.md)
- ✅ [ADMIN-US-243 主干保护：三档与审批阶段配置](stories/collaboration/ADMIN-US-243-space-settings-protection-stages.md)
- ✅ [ADMIN-US-245 邀请：按角色、落地卡片一键加入](stories/collaboration/ADMIN-US-245-role-based-invite-landing-card.md)
- ✅ [ADMIN-US-246 实体接入工作台：声明、启动期校验与数据模式升级](stories/collaboration/ADMIN-US-246-entity-space-declaration-schema-rollout.md)
- ✅ [ADMIN-US-247 工作台的搜索、概览与命令面板](stories/collaboration/ADMIN-US-247-team-space-search-dashboard.md)
- ✅ [ADMIN-US-248 工作台规模、配额与保留](stories/collaboration/ADMIN-US-248-space-scale-quota-retention.md)
- ✅ [ADMIN-US-259 审计日志](stories/collaboration/ADMIN-US-259-space-audit-log.md)
- ✅ [ADMIN-US-272 退出工作台与接任](stories/collaboration/ADMIN-US-272-leave-space-succession.md)
- ✅ [ADMIN-US-278 协作界面的下拉、输入框、复选框与开关、模态对话框换成 ui-sdk](stories/collaboration/ADMIN-US-278-collaboration-controls-ui-sdk.md)
- ✅ [ADMIN-US-292 给已登记的实体加一个可空字段](stories/collaboration/ADMIN-US-292-nullable-field-on-existing-entity.md)

### ADMIN-EPIC-008 分支与工作树

- ✅ [ADMIN-US-249 工作分支：保存即有分支与顶栏分支芯片](stories/collaboration/ADMIN-US-249-working-branch-and-branch-chip.md)
- ✅ [ADMIN-US-250 本机一致性保护：多标签页、切换与拉取期间不写错分支、撤销边界](stories/collaboration/ADMIN-US-250-local-consistency-multi-tab-undo-boundary.md)
- ✅ [ADMIN-US-252 离线开工](stories/collaboration/ADMIN-US-252-offline-start.md)
- ✅ [ADMIN-US-253 分支管理：列表、改名、归档、恢复与删除](stories/collaboration/ADMIN-US-253-branch-management.md)
- ✅ [ADMIN-US-254 团队分支：看见同事在改什么，并能移交](stories/collaboration/ADMIN-US-254-team-branches-transfer.md)
- ✅ [ADMIN-US-255 看得懂的差异与冲突处理](stories/collaboration/ADMIN-US-255-readable-diff-conflict-resolution.md)
- ✅ [ADMIN-US-256 更新分支：把主干新版本并进仅在此设备或未送审的分支](stories/collaboration/ADMIN-US-256-update-branch-local-or-unreviewed.md)
- ✅ [ADMIN-US-257 接替已送审的分支并留痕](stories/collaboration/ADMIN-US-257-succeed-reviewed-branch-with-trace.md)
- ✅ [ADMIN-US-258 版本历史、对比与恢复](stories/collaboration/ADMIN-US-258-version-history-compare-restore.md)
- ✅ [ADMIN-US-273 新建分支时带走已推送分支上的未推送修改](stories/collaboration/ADMIN-US-273-carry-pushed-branch-changes-to-new-branch.md)
- ✅ [ADMIN-US-276 协作三页照 GitHub Desktop 与 GitHub：我的修改与历史合成一页、审计与分支页改版](stories/collaboration/ADMIN-US-276-github-style-collaboration-pages.md)

### ADMIN-EPIC-009 主干保护与审核精简

- ✅ [ADMIN-US-262 一步送审与请求合并](stories/collaboration/ADMIN-US-262-one-step-submit-request-merge.md)
- ✅ [ADMIN-US-263 审核一屏完成：合并条件清单、批准并合并与自动合并](stories/collaboration/ADMIN-US-263-single-screen-review-merge-checklist.md)
- ✅ [ADMIN-US-264 主干无冲突前进时保留已有批准（空间开关）](stories/collaboration/ADMIN-US-264-keep-approvals-on-clean-advance.md)
- ✅ [ADMIN-US-275 压缩合并：每次合并在主干上只留一个单父版本](stories/collaboration/ADMIN-US-275-squash-merge-single-parent-main.md)
- ✅ [ADMIN-US-277 变更请求照 GitHub 的拉取请求：列表 /pulls、详情 /pull/:id 分三个页签，分支页可以新建变更请求](stories/collaboration/ADMIN-US-277-github-style-change-requests.md)
- ✅ [ADMIN-US-265 变更请求收件箱、通知与在线成员进入外壳](stories/collaboration/ADMIN-US-265-review-inbox-notifications-presence-in-shell.md)

### ADMIN-EPIC-010 本机工作台库下线

- ✅ [ADMIN-US-267 本机工作台库下线](stories/collaboration/ADMIN-US-267-migrate-local-data-into-personal-space.md)
- ✅ [ADMIN-US-268 工作台的导出与云端重建](stories/collaboration/ADMIN-US-268-backup-restore-cloud-reconcile.md)

### ADMIN-EPIC-011 混合写入与访客读取

- ✅ [ADMIN-US-281 安装集加入平台的日志同步 SQL：安装顺序、分区函数与安装集核对](stories/collaboration/ADMIN-US-281-mixed-install-set.md)
- ✅ [ADMIN-US-282 商品仅经变更请求进主干，公开商品随合并发布到只读的公开投影](stories/collaboration/ADMIN-US-282-catalog-via-pr-public-projection.md)
- ✅ [ADMIN-US-283 用户端应用：一个 Angular 页面，不登录就能看公开商品，内容自动更新](stories/collaboration/ADMIN-US-283-visitor-public-catalog-page.md)
- ✅ [ADMIN-US-284 订单服务端优先：订单与订单项只经服务端命令写入，本机照常离线操作](stories/collaboration/ADMIN-US-284-direct-write-orders.md)
- ✅ [ADMIN-US-287 管理端订单管理：成员处理用户下的订单，订单不分分支](stories/collaboration/ADMIN-US-287-admin-order-management.md)
- ✅ [ADMIN-US-285 用户端登录与购物车：普通用户的购物车直写在个人分区，跨设备自动同步](stories/collaboration/ADMIN-US-285-storefront-login-cart.md)
- ✅ [ADMIN-US-286 用户端下单与我的订单：结算是服务端命令、离线也能发起，订单进工作台由成员处理，结果自动回到用户端](stories/collaboration/ADMIN-US-286-storefront-checkout-my-orders.md)
- ✅ [ADMIN-US-289 独立订单库复用资产页的实体管理交互](stories/collaboration/ADMIN-US-289-orders-entity-list.md)
- ✅ [ADMIN-US-288 用户端按时机选同步范围：只改了购物车时这一轮只同步购物车](stories/collaboration/ADMIN-US-288-storefront-scoped-auto-sync.md)

### ADMIN-EPIC-012 独立仓库

- 🚧 [ADMIN-US-293 商城的服务端归模板](stories/collaboration/ADMIN-US-293-shop-server-in-template.md)
- 🚧 [ADMIN-US-005 模板在自己的仓库里构建、测试与部署](stories/platform/ADMIN-US-005-standalone-repository.md)
