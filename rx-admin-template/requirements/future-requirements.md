# Admin 产品后续方向

## 当前孵化

先在本仓库形成可维护的应用模板基线，再通过一组新业务实体与一个非 CRUD 页面检验实际扩展成本。对应 [ADMIN-US-101](stories/domain/ADMIN-US-101-replace-sample-domain.md) / [ADMIN-US-102](stories/domain/ADMIN-US-102-custom-pages-navigation.md)，不先设计额外插件系统。

认证和数据协作的首版在产品私有包实现：

- [ADMIN-EPIC-002](epics/ADMIN-EPIC-002.md) 负责 Supabase 邮箱认证、团队工作区、权限隔离、任务草稿和跨设备同步。
- [ADMIN-EPIC-003](epics/ADMIN-EPIC-003.md) 负责 GitHub PR 式数据变更中心、讨论、审核、冲突、合并和审计。

同步、空间与分支体验的重做归 ADMIN-EPIC-006～010。各故事与 Epic 的状态只看 [status-overview](status-overview.md)，本页只记后续方向。现有 Supabase 适配器、working tree、sync、历史和分支比较能力不能替代团队授权、PR 生命周期或服务端原子合并验收。

## 协作首版边界

首版闭环按以下顺序规划：可信初始化首个团队 → 邮箱验证码登录与邀请 → 选择团队 → 权限隔离 → 显式接入本地数据 → 任务草稿 → 提交及同步 → 数据 PR → 讨论和字段定位 → 差异检查 → 三方冲突处理及最终候选 → 候选审核 → 有权限原子合并 → 审计与恢复草稿。

首版保留本地保存，不因登录自动上传旧库；保存、同步和合并是三个不同动作。共享分支的数据变化只有在服务端原子合并后才对团队共享，普通客户端不能直写。离线、邀请、双设备分叉、候选和多人审核的共同规则见 [共享契约](collaboration-contract.md)。

## 近期收口候选

### 公开商品发布闭环与用户端更新时效

登记日期为 2026-12-16。当前不新增 `ADMIN-US-*` 故事，不计入交付统计。公开商品的核心链路已经由 [ADMIN-US-282](stories/collaboration/ADMIN-US-282-catalog-via-pr-public-projection.md)、[ADMIN-US-283](stories/collaboration/ADMIN-US-283-visitor-public-catalog-page.md) 与 [ADMIN-US-288](stories/collaboration/ADMIN-US-288-storefront-scoped-auto-sync.md) 交付。本候选用于收口发布可靠性，避免把工作台数据主干、Git `main`、静态部署和本地开发页面混成一件事。

#### 结论

✅ 值得做。它直接闭合“后台上新商品、合并到工作台主干、用户端看到新商品”的业务链路。核心实现已经存在，后续重点是验收口径、环境绑定、失败可见性和运行监控。

更新时效已定（产品负责人 2026-12-24 确认）：在线、页面可见时，公开商品合并成功后在一个自动同步周期内更新，周期为 60 秒。重新打开、回到前台和恢复联网时立即触发一次尽力同步。访客不接入实时通知。

#### 用户价值

- 合并成功后，公开商品能够自动进入用户端，不需要用户点击推送、拉取或刷新。
- 管理端商品主干与用户端公开目录之间有清晰的发布边界。
- 商品改价、改可见范围、撤下和新增都能按同一条链路验收。
- 失败时能区分合并失败、部署未升级、环境指向错误、同步失败和离线旧内容。

#### In Scope

- 明确“主分支”的含义。业务数据使用工作台主干，Git `main` 只负责代码和配置版本。
- 验证公开商品投影与商品合并事务一起提交或一起回滚。
- 验证数据库迁移、同步登记、RLS 读策略和发布触发器按正确顺序部署。
- 验证 `http://127.0.0.1:4210/` 通过 `/collaboration-api/config` 连接到与管理端相同的后端项目和部署工作台。
- 固化默认时效。在线且页面可见时，成功合并后的目录更新不超过一个 60 秒同步周期，再加网络处理时间。
- 固化以下场景的浏览器验收。新增公开商品、改价、公开与内部切换、撤下、页面无刷新更新、断网保留旧内容、恢复联网后更新。
- 增加运行观察项。合并成功时间、公开投影更新时间、用户端最近一次完整同步时间、同步失败次数和部署版本。
- 验证公开接口只暴露商品标识、名称、分类和售价，不暴露成本价、工作台标识和内部商品。
- 验证多工作台环境下，用户端只读取部署工作台的公开商品。

#### Out of Scope

- 为访客公开目录引入 Realtime 推送。只有在业务确认需要低于一个同步周期的时效后再单独立项。
- 通用实体发布框架。当前商品发布仍沿用商品专用公开投影。
- 支付、库存、退款、商品详情、图片和搜索引擎收录。
- 通过重新构建静态前端来发布新商品数据。商品数据由工作台主干和公开投影提供。

#### 主要风险

- 页面可能在最长一个同步周期内显示旧价格，结算时仍需以服务端校验结果为准。
- 本地页面连接的后端项目或工作台错误时，后台上架成功不会出现在页面上。
- 迁移或同步登记缺失时，商品主干可能更新而公开目录不可读。
- 多工作台部署存在选错工作台的风险。
- 可见页面按周期同步会随访客数量增加读取压力。
- 离线和隐藏页面保留旧内容属于既定行为，不能误报为发布失败。
- 公开投影字段扩展时可能把成本价或内部标识带出工作台，必须保留安全回归。

#### 立项门槛

1. 默认 60 秒时效满足业务：产品负责人 2026-12-24 已确认。以后要求合并后数秒内可见时，另立实时通知故事。
2. 发布环境确认管理端、用户端和协作服务使用同一 Supabase 项目及同一部署工作台。
3. 完成新增、改价、可见范围切换、撤下、回滚、离线恢复和多工作台场景的 E2E。
4. 部署门禁覆盖迁移顺序、公开投影一致性、RLS 和公开字段泄露检查。
5. 具备投影更新和用户端同步失败的监控入口，再进入正式故事排期。

实现参考见 [ADMIN-US-282](stories/collaboration/ADMIN-US-282-catalog-via-pr-public-projection.md)、[ADMIN-US-283](stories/collaboration/ADMIN-US-283-visitor-public-catalog-page.md)、[ADMIN-US-288](stories/collaboration/ADMIN-US-288-storefront-scoped-auto-sync.md)、[部署手册](../deploy/README.md) 与用户端 [README](../apps/storefront/README.md)。

## 后续候选

- OAuth、企业 SSO 和更复杂的账号恢复：在邮箱验证码首版稳定且有明确身份提供方需求后，另建故事和验收环境。
- 独立仓库启动模板：应用基线、真实业务扩展和协作闭环稳定且确有独立项目需要时，再评审工程边界、依赖与独立验收。
- 桌面宿主、跨产品通知和合规审计导出：需要具体宿主和合规场景后另行立项。

### 2026-11-17 缺口分析登记的候选

以下来自 2026-11-17 用户故事缺口分析，尚未立项，均不参与当前故事关闭；立项时按 [CONVENTIONS](CONVENTIONS.md) 分配编号。部署与运维闭环已建为 [ADMIN-US-217](stories/collaboration/ADMIN-US-217-production-deployment-operations.md)。

Admin 模板通用能力：

- 账号与个人设置：设备会话列表与远程注销、修改邮箱后的邀请匹配规则、注销账号时团队数据的移交或锁定。
- CSV 导入导出：按当前筛选导出；导入进入任务草稿，复用 [ADMIN-US-204](stories/collaboration/ADMIN-US-204-local-context-explicit-import.md) 的预览与不直写共享数据语义，并给出字段映射和错误报告。
- 批量操作与回收站：多选批量编辑或删除进入当前任务草稿，删除默认可在期限内恢复，恢复与清理同样经过 PR 审核。
- 通知中心的批量已读与跨空间汇总：全局入口、未读计数与「待我审核」筛选已由 [ADMIN-US-265](stories/collaboration/ADMIN-US-265-review-inbox-notifications-presence-in-shell.md) 立项，这里只剩批量已读和跨空间的统一列表。
- 无障碍产品门禁：三端共享 a11y 套件覆盖外壳、实体页与协作页（PR 四页签、评论、审批）。
- 性能预算持续门禁：首屏体积与 Dashboard 查询预算进入 CI，协作 PR 列表与差异页纳入预算；T04 / T05 目前只是一次性验证。

协作深度（各故事 Out of Scope 中的高价值项）：

- 记录级部分提交与多 PR 拆分（[ADMIN-US-205](stories/collaboration/ADMIN-US-205-task-draft-continuous-editing.md)、[ADMIN-US-207](stories/collaboration/ADMIN-US-207-data-pr-lifecycle.md)）。
- 字段级权限与数据脱敏，与六类操作权限正交（[ADMIN-US-203](stories/collaboration/ADMIN-US-203-permission-server-isolation.md)）。
- 审核人自动分配与审批代理，与多级审批衔接（[ADMIN-US-209](stories/collaboration/ADMIN-US-209-review-approval.md)、[ADMIN-US-216](stories/collaboration/ADMIN-US-216-multi-level-approval.md)）。

增强与扩展（依赖真实场景或首版闭环稳定）：Webhook 与外部集成（带签名校验）、PR / 记录 / 通知的深链分享、统计口径确认后的报表与图表、富文本评论与附件、组织层级与跨团队共享、移动端完整验收（表单、协作页、离线）。

### 同步、空间与分支体验重做移出本轮的候选

[ADMIN-EPIC-006](epics/ADMIN-EPIC-006.md)～[ADMIN-EPIC-010](epics/ADMIN-EPIC-010.md) 立项时明确不做、留作候选的能力；取舍理由见[实施计划](plans/sync-workbench-redesign-tasks.md#已考虑并否决的做法)与各故事的 Out of Scope。原候选里的自助创建团队、主干版本时间线与两版本对比已分别立项为 [ADMIN-US-244](archive/collaboration/ADMIN-US-244-self-serve-team-space-lifecycle.md) 与 [ADMIN-US-258](stories/collaboration/ADMIN-US-258-version-history-compare-restore.md)；2026-12-01 的 [D-25](decisions.md#d-25废除空间统一进共享工作台取消直接推送以压缩合并进入主干) 废除空间之后，ADMIN-US-244 不交付，下列候选里与空间有关的几条相应改写。

- 数据范围级的账号差异：不同账号看到不同记录或字段。本轮的差异只到协作动作与菜单页面级，D-25 之后也没有拆空间这条出路，需要隔离数据时各自部署一套；要做需要新的授权模型，并让提交通道支持按分区下发。
- 私有分支：已推送的分支对工作台内有查看权的成员可读（D-24）。要做私有分支，提交需记所属分支，并收紧全部读面。
- 未推送修改的云端草稿备份与远程抹除其他设备上的本机数据：本轮只做拦截、导出与提醒，未推送的修改只在一台设备上（ADMIN-US-234）。
- 勾选式部分推送与逐条放弃：推送与放弃都作用于当前位置的全部修改；与上面的记录级部分提交是同一件事。平台没有选择性提交（根 epic-006 的非目标已裁决），本轮只为超过单个版本上限的修改立「超限拆分」。
- 行级「未推送」标记：等平台给三端 `EntityList` 行装饰位；本轮信息在「我的修改」页与侧栏徽标。
- 合进主干以外的分支：变更请求第一期只合入主干（D-25）。出现「先汇总再进主干」的实际场景时立项，届时要引入分支级的合入权，放宽分支版本单父的约束并改合并基。
- 工作树内拉取与更新分支、为同事的分支或此设备尚未取回的分支新建工作树：不再是候选。ADMIN-US-260 已按 [D-38](decisions.md#d-38撤回受阻的五条故事并归档) 撤回并归档，Admin 不提供工作树。
- 基于同事的分支新建分支、多人共写同一条分支。
- 同屏并排对比两条分支的完整数据。
- 更细的恢复：只恢复选中的几条记录，或只撤销某一个版本而保留其后的版本；本轮恢复是整体回到某个主干版本（ADMIN-US-258）。
- 一个部署里有多个工作台（多租户）与跨工作台的数据流动、跨分支搜索：D-25 之后一个部署一个工作台，服务端保留了工作区维度，需要时再开放（ADMIN-US-237、ADMIN-US-247）。
- 浅历史载入：等平台导入支持已知浅边界；本轮首次进入工作台下载主干全部历史并显示进度。
- 按账号的存储份额之外的全站总量配额：D-25 之后没有个人空间，存储上界就是工作台的配额（ADMIN-US-248）。
- 运维级清除误推的内容：版本只增不删（契约 C09），误把个人信息或密钥推到云端后，产品内没有清除路径，只能由部署者在数据库层处置。出现真实的误推事件或合规要求（如删除个人数据的请求）时立项，立项时再定清除的粒度，以及它对版本不可改写、合并预览与审计可追溯的影响。
- 注销账号时清除云端数据：本轮不提供；工作台由部署方建立，不提供删除（D-25）。
- 更多字段类型进入提交通道（JSON、数组、键值、大整数、二进制与加密字段），以及管理员在界面里登记数据模式：本轮含这些字段的实体不能进工作台，ADMIN-US-246 的启动期校验直接报错；本机工作台库下线之后（ADMIN-US-267）也不再有「仅本机」的实体，升级由部署命令执行。
- 审核流程的增强：送审时指定审核人与催办、批量审核与定时合并、自动合并在批准以外的时机触发、已凑够批准等待合并的提醒（ADMIN-US-262、ADMIN-US-263、ADMIN-US-265）。
- 站外通知与系统代发邀请邮件：本轮通知只在站内铃铛，邀请只做复制链接与邀请文案。
- 云端备份与导出文件加密：本轮导出的清单文件未加密并在页面写明（ADMIN-US-268；D-29 之后不提供从备份文件恢复）。

### 平台能力候选（来自协作后端收敛）

[ADMIN-US-221](stories/collaboration/ADMIN-US-221-task-drafts-on-working-tree.md) 需要的平台能力已于 2026-11-17 在根 requirements 以 [epic-014](../../requirements/epics/epic-014-commit-graph-remote-exchange.md) 立项，不再是候选：导入远端提交与多父提交见 [US-319](../../requirements/stories/collaboration/US-319-remote-commit-import.md)，`discard()` / `restore()` 回写业务表见 [US-320](../../requirements/stories/collaboration/US-320-discard-restore-projection.md)。仍留作候选的只有：

- 三方字段级合并与「停在合并状态由用户裁决」：目前只有产品服务端的 `mergeRecords` 实现；平台需要时再上移，不作为 ADMIN-US-221 的前置（2026-11-28 已登记为平台 US-322，见下节）。

### 平台能力候选（来自 Supabase 接入标准化）

2026-11-28 owner 定方向（[D-11](decisions.md#d-11supabase-接入走平台标准层)）：连 Supabase 走平台标准逻辑。连接层的平台缺口已立项，由 [ADMIN-EPIC-005](epics/ADMIN-EPIC-005.md) 消费（平台 US-237 会话层、US-039 整库一个作用域、US-238 只接身份与授权）。Admin 独有、日志同步给不了的部分在根 requirements 登记为 [epic-017](../../requirements/epics/epic-017-pr-only-team-data.md)，owner 2026-12-18 已解锁（[D-41](decisions.md#d-41协作服务端迁到平台)），平台一侧已全部交付：

- [US-321](../../requirements/stories/collaboration/US-321-supabase-commit-exchange.md) Supabase 上的提交图远端交换；
- [US-322](../../requirements/stories/collaboration/US-322-pr-only-write-mode.md) 仅经 PR 写入；
- [US-239](../../requirements/stories/adapter/US-239-supabase-team-membership-realtime.md) 团队成员、邀请与协作实时。

三条都已交付；协作服务端已由 [ADMIN-US-290](stories/collaboration/ADMIN-US-290-collaboration-on-platform-team.md) 迁上去，迁移评审列出的平台缺口按 [D-42](decisions.md#d-42协作服务端迁到平台的做法) 在根 epic-017 下登记为 US-334～US-343。

### 平台能力候选（来自混合写入）

验证与立项条件见[路线图](roadmap.md#后续验证与优化日志游标与全库锁)：

- 日志写入不再全库排队。平台靠一把全库咨询锁让日志 id 顺序等于提交顺序，所有写日志的事务都排它。候选做法是按实体与分区缩小锁的范围（拉取游标本来就按实体与分区分开），或者让拉取只读到最老的未提交事务之前。[并发基准](plans/append-lock-benchmark-verification.md)测得 3～4 个同时在途的写事务就饱和（本机 560～660 次写入/秒），Admin 模板面向的部署到不了，暂不立项；线上写日志的事务长期超过每秒一两百次、发布合并变得频繁或很大、或要承接集中下单时，在根 requirements 立项。

### 2026-11-17 代码评审登记的工程收敛

- 三端领域模块下沉产品私有包（2026-12-24 按代码复核）：登记时列的 `dashboard-model`、`dashboard-activity-query`、`dashboard-activity-source`、`record-search`、`backup-ops`、`workbench-activity-index` 已不在仓库里。`apps/{angular,react,vue}/src/app/` 下仍逐字节相同、同一修复要改三份的模块是：`entities/` 的 `asset-entities`、`catalog-entities`、`collaboration-labels`、`entity-labels`、`entity-registry`、`planning-entities`、`workbench-entities`，`i18n/` 的 `domain-messages`、`page-messages`、`workbench-i18n`，`shell/` 的 `workbench-page-settings`，以及用例替身 `validation/fake-vtable`、`validation/fake-vtable-editors`。`entity-registry`、`workbench-entities` 与 `workbench-i18n` 经各端的 `app-config.ts` 读取 `app.config.json`，下沉前需先设计配置注入，并评估对独立仓库启动模板导出的影响。
- E2E 表格工具的稳定测试出口：三端共享的全栈用例（`packages/collaboration/e2e/app/app-support.ts` 与 `e2e/shell/`、`e2e/support/` 里的几个文件）读取 VTable 私有内部（`__vtable__`、scenegraph、内部 records），需由 `rx-model` 三端绑定提供公开、对称的测试出口后替换，表格实现重构才不会连带打碎 E2E。

### 代码评审确认成立、待决策后再修的项

以下问题经代码评审确认成立，但修法要先有产品或设计决定，或代价远超当前收益，现版本不修；均不参与当前故事关闭，立项时按 [CONVENTIONS](CONVENTIONS.md) 分配编号。每条写明现状、不修的原因、要先定的口径和必须处理的时机。协作包内的路径相对 `packages/collaboration/`。

已有故事承接的两条在原处补充，不在这里重复：离线外壳的缓存不淘汰、按资源计时列表清理会误删，见 [ADMIN-US-239](stories/collaboration/ADMIN-US-239-first-load-offline-import-local.md) 的离线资源一段；邀请令牌随待确认请求写进 `sessionStorage`，见 [ADMIN-US-245](stories/collaboration/ADMIN-US-245-role-based-invite-landing-card.md)「令牌不进本机存储」。

- **共享记录的整表读取**。现状：读取函数 `public.admin_shared_records()`（迁移 `202612200290_team_storage.sql`）在 `p_record_ids` 为 NULL 时把该空间的全部主干记录（平台的 `rx_team.records`）聚合成一个 jsonb 返回，没有分页与上限；控制器的共享数据缓存按共享头失效，首次进入与每次共享头变化后都经 `CollaborationReader.records()` 走这条路。单次合并的代码硬上限是 10000 条记录（契约 C10 对外声明 5000 条），记录总量没有上限。不修的原因：分页要同时改函数签名、读取源与客户端的刷新方式，做法取决于首次载入的数据量预期，目前没有规模数据。先定：单个空间共享记录的预期规模；改为按记录标识分页读取（定每页条数），还是在契约 C10 写明记录规模上限、保留整表读取。必须处理：单个空间的共享记录到万条量级，或首次载入在移动端、弱网下超时。最早能给出数据的是 [ADMIN-US-248](stories/collaboration/ADMIN-US-248-space-scale-quota-retention.md) 的规模复测。
- **错误收集器的日志不轮转**。现状：本地预演栈的收集器（`deploy/local/collector/index.ts`）把错误逐条追加到 `errors.jsonl`，不轮转、没有大小上限，`GET /events` 每次整份读入。不修的原因：演练脚本 `deploy/scripts/monitor-drill.mjs` 按演练前后的事件条数切片找新事件，直接限条数或截断会让演练找错事件。先定：轮转方式（按大小、按天，或只留最近 N 条）；演练改用什么定位新事件（事件标识、时间戳或游标）。必须处理：预演栈长期运行、文件大到 `/events` 明显变慢时。只影响本地预演栈，托管环境的监控告警由 [ADMIN-US-270](stories/collaboration/ADMIN-US-270-hosted-supabase-reverification.md) 复验。
- **讨论线程的全量加载**。现状：回复、编辑评论与解决线程三条命令经 `src/server/scope.ts` 的 `threadAction` 在线程行锁下加载该线程的全部评论，写回时 `src/server/state-changes.ts` 的 `threadChanges()` 对前后评论列表整体比较；单条命令的成本随线程长度线性增长，N 条评论的线程累计 N²。现有 180 条评论的集成用例在预算内。不修的原因：只比较命令涉及的评论或窗口化加载，都要同时改引擎的线程状态与 `PgWorkspaceLoader` 的加载方式，当前的线程长度用不到。先定：设单个线程的评论数上限（超过后拒绝或要求新开线程），还是窗口化加载（只载入命令涉及的评论与线程元数据）。必须处理：出现数百条以上评论的线程，或讨论命令的锁等待在监控里可见。
- **回执指纹含整份冲突选择**。现状：`src/server/engine.ts` 的 `requestFingerprint()` 对候选命令取规范化后的整个命令，冲突选择 `resolutions`（至多一万条，受单个请求体 4 MiB 约束）原样进入回执的指纹列；审计详情已只记条数（`auditDetails()` 的 `resolutionCount`）。回执在私有表、保留 30 天（`receiptRetentionMs`），不随审计发给成员。不修的原因：改存摘要要在引擎里求哈希，协作包的 `sha256Hex()`（`src/server/encoding.ts`）是异步的，而引擎是同步纯函数。先定：在引擎外先算好摘要再传入（改引擎入参），改用 `@aiao/rx` 的同步 `sha256Hex`（协作包已依赖该包），还是保持现状；改口径时保留期内的旧回执怎么比较（按旧口径兼容或一次性迁移），否则部署后重放会被当成换参数复用幂等键。必须处理：回执表在保留期内明显膨胀（大冲突候选被反复提交），或回执需要导出、复制到别处。
- **数据 PR 视图的全量重绘**。现状：`src/client/pr-view.ts` 的 `recordPicker()` 在每次整块重绘时为目标版本与候选的全部共享记录重建下拉选项；成员上下线、内容加载完成、通知已读都会触发重绘，共享记录上万条时每次重建上万个节点。差异表 `diffTable()` 与三方合并预览同样无条件全量构建。不修的原因：记忆化只能缓解，根治要把下拉换成搜索型或虚拟化列表，属于界面改版；[ADMIN-US-255](stories/collaboration/ADMIN-US-255-readable-diff-conflict-resolution.md) 会改写这几个部件。先定：下拉是否改为搜索型或虚拟化；差异表与合并预览是否像记录表、提交内容一样按需展开。必须处理：团队共享记录到数千条、PR 视图出现可感知卡顿；ADMIN-US-255 改写这几个部件时是一并处理的时机。
- **在线成员的身份由会话自报**。现状：在线状态是私有频道的 Realtime Presence，载荷由各会话自己上报；`src/client/workspace-feed.ts` 的 `sessionsOf()` 已对 `userId` 做标识字符集校验，但客户端无法核实上报者就是该成员，成员可以把自己显示成另一名成员。在线状态不授予任何权限（[ADMIN-US-215](stories/collaboration/ADMIN-US-215-presence.md) AC#5），界面只显示成员列表里的人。不修的原因：杜绝冒充要由服务端签发或校验在线身份，客户端做不到；目前没有任何决定依赖在线身份。先定：是否需要服务端签发或校验在线身份；需要时，由服务端代为上报，还是签发可在客户端验证的在线身份。必须处理：在线状态开始带问责或决策含义（例如「正在审核」占用、按在线分派），或 [ADMIN-US-265](stories/collaboration/ADMIN-US-265-review-inbox-notifications-presence-in-shell.md) 把在线成员放进顶栏时复评。
- **资产状态的默认值未本地化**。现状：三端 `apps/{angular,react,vue}/src/app/entities/asset-entities.ts` 中 `Asset.status` 的模型默认值是中文「在用」，英文界面新建资产时表单里显示未翻译的中文，`packages/collaboration/e2e/app/i18n.spec.ts` 断言了这个值。`status` 是自由文本，没有「取值 → 文案」的翻译机制；[ADMIN-US-003](stories/platform/ADMIN-US-003-client-i18n.md) 的边界是只翻译显示名，不改写字段默认值与业务值。不修的原因：本地化要改数据契约，不是界面文案改动。先定：默认值是否本地化；要本地化，就改为语言无关的代码值加展示层翻译（需要取值翻译机制），迁移已落库的「在用」，并同步协作包的 `src/client/team-entities.testing.ts` 与数据模式相关用例。必须处理：模板面向英文用户交付，或接入方反馈默认值语言不一致。

## Angular 与 Vue 的三端补验（D-30）

[D-30](decisions.md#d-30本轮收口只以-react-端验收angular-与-vue-不作为放行条件) 那一轮只以 React 端验收的 AC，已按 [D-40](decisions.md#d-40恢复三端放行) 第 1 项在 Angular 与 Vue（含 `-en` 项目）上补跑同一份全栈用例，三端通过、三端比对（ADMIN-US-225 AC#7）通过，没有缺口，逐条见[验收台账](verification-report.md#三端补验d-40)。之后改协作包、三端宿主或全栈用例的 PR 按 D-40 第 2 项以 CI 三端分片与三端比对放行。ADMIN-US-242 AC#6 的夹具三端都有（`apps/<端>/src/e2e-fixture/` 加各端的 `build-e2e`），全栈入口托管三端的用例构建。

剩下的只是文字：`e2e/shell/` 里部分用例的标题与注释仍写「按 D-30 只在 React 上验收」（如 `terms-walkthrough.spec.ts`、`team-branches.spec.ts`、`schema-rollout.spec.ts`、`space-access-declaration.spec.ts`），与现在的放行口径不符，随之后改这些文件的 PR 去掉；标题是三端比对的用例键，三端一起换，不影响比对。
