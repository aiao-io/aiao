---
id: epic-004-future-features
status: In Progress
startDate: 2026-06-01
targetDate: 2026-12-01
owner: jimmy
---

# 未来功能

## 愿景

为 Aiao 规划全文搜索、桌面原生文件存储等中长期能力。

## 目标

- [x] SQLite FTS5 全文搜索引擎集成
- [x] PGlite 原生全文搜索集成
- [x] Electron/Tauri 桌面应用连接原生本地 SQLite 文件
- [x] Electron 主进程托管 PGlite data directory 与跨 IPC 事务
- [x] `rx-plugin-storage` 文件内容落入桌面应用数据目录（Electron 先行，Tauri 随 US-210）
- [x] 微信小程序逻辑层的实验性 wa-sqlite 路径纳入门禁与公开能力矩阵
- [ ] 小程序只支持微信，移除抖音与支付宝宿主（[US-251](../stories/adapter/US-251-miniprogram-wechat-only.md)）；构建配置一行接入，在微信开发者工具里走查通过（[US-219](../stories/adapter/US-219-taro-plugin.md)）
- [ ] 默认推荐的浏览器适配器自带全文搜索（[US-252](../stories/adapter/US-252-default-adapter-sqlite-wasm.md)）
- [ ] Electron 与 Tauri 的本地数据库支持全文搜索（[US-255](../stories/adapter/US-255-desktop-full-text-search.md)，立项池）
- [x] QueryCache 生产路径：`getRepository` / EntityManager 在 `SyncType.QueryCache` 时走 `QueryCacheEngine`（`@aiao/rx-plugin-querycache`，需同时装 history / sync 两个插件；远端权威 + sqlite 行缓存）
- [x] HTTP 远程适配器：已有 REST API 可挂 `adapter:remote`，本地 sqlite 独立注册为行缓存
- [x] HTTP 协议文档的可执行验收：参考后端 + 真实 fetch 证明 `http-protocol.md` 可互通
- [x] HTTP 协议的浏览器端到端 demo：Angular + 真实数据库后端 + 跨源，补齐 CORS 与 `RuleGroup → SQL` 两处空白
- [x] QueryCache 的远端变更实时同步：core 失效上报口 + HTTP 可选变更通知通道，让别的客户端的写自己走到屏幕上
- [x] 本地数据库一致性备份与恢复：保留数据库完整状态，按 adapter 能力分阶段支持
- [x] 实例级实体同步配置覆盖：同一实体类跨前后端复用，同步策略由实例显式选择
- [x] 会话录制回放与失败现场数据还原：e2e 失败留下失败尝试的 trace，需要时导出失败时刻的库供导入调试；应用内会话录制（价值门禁 owner 2026-10-01 豁免）
- [x] 实体元数据能声明 CHECK、条件唯一、区间排他与生成列，业务不变量落在存储层而不只活在仓储方法里（[US-030](../stories/core/US-030-declarative-storage-constraints.md)）
- [x] 普通实体可声明手动排序（整表或按分组字段），三端 Todo 列表可拖拽调整先后并落库
- [x] 三端 demo 的树菜单与文件管理器改用可排序树实体，排序键一律由 core 给出，同一操作三端结果一致
- [ ] rx-model 表单按属性显示友好错误，可靠归因保存约束，三端保持相同的修正与重试体验
- [x] 关系模型的推拉同步：跨仓推送按外键依赖排序，多对多关联与双向一对一能同步，dev-rx-supabase 有关系数据的端到端演示
- [x] 给已有实体加字段后旧库能直接升级，补不了的列在连接时报错（[US-045](../stories/core/US-045-add-columns-to-existing-tables.md)）
- [ ] 应用级写入规则：单条、批量与界面写入同口径，派生写入在同一个事务里（[US-046](../stories/core/US-046-app-write-rules.md)，立项池）

## 当前交付

- US-223（UPDATE 落库语义）与 US-224（级联删除变更日志）已交付，验证范围见各 story 的验证记录。
- 关系数据同步已交付，顺序为 US-037 → US-227 阶段 A → US-228 → US-227 阶段 B → US-038 → US-227 阶段 C。US-038 在同步层支持外键成环（`rx_mutations` 的延迟列），US-227 用 demo 自有的表。

## 故事

> 本清单只列范围，**不带状态**。状态见 [status-overview](../status-overview.md)（真相源是各 story 的 YAML `status`）。

- [全文搜索](../stories/future/US-702-full-text-search.md) — `@aiao/rx-plugin-search`（FTS5 + 三端绑定 + parity e2e + perf baseline）
- [PGlite 全文搜索](../stories/future/US-703-pglite-full-text-search.md) — tsvector/GIN 与现有搜索 API 集成
- [US-207 Electron 连接本地 SQLite 文件](../stories/adapter/US-207-desktop-local-database.md) — 桌面本地 SQLite 的 Electron 半边：`node:sqlite` 文件路径与共享桌面 host 契约
- [US-208 Electron PGlite 数据目录与事务宿主](../stories/adapter/US-208-electron-pglite-data-directory.md) — 从 US-207 拆出，依赖其抽出的 host 契约；不含 Tauri
- [US-210 Tauri 连接应用作用域 SQLite 文件](../stories/adapter/US-210-tauri-sqlite-local-database.md) — 桌面本地 SQLite 的 Tauri 半边：自写 Rust command 持有 `rusqlite::Connection`
- [US-209 微信小程序 wa-sqlite 适配器](../stories/adapter/US-209-miniprogram-adapter.md) — 实验性平台扩展，仅微信逻辑层
- [US-219 Taro 插件一行接入小程序 adapter 的构建配置](../stories/adapter/US-219-taro-plugin.md) — US-209 的接入面：demo 里的构建前提搬进 `@aiao/rx-taro`，不扩大平台支持面
- [US-251 小程序只支持微信](../stories/adapter/US-251-miniprogram-wechat-only.md) — 移除抖音、支付宝宿主与专用应用；破坏性改动，随 0.1.0
- [US-252 默认推荐的浏览器适配器换成 sqlite-wasm](../stories/adapter/US-252-default-adapter-sqlite-wasm.md) — 先量体积与打开时间再换；不弃用任何适配器
- [US-255 桌面数据库支持全文搜索](../stories/adapter/US-255-desktop-full-text-search.md) — 宿主注册中文分词函数后放行；立项池
- [US-504 Electron 本地文件存储](../stories/plugin/US-504-electron-local-file-storage.md) — 文件内容落 `userData/rx-files`，与桌面 SQLite 同一备份域；窄接口 `StorageFilesystem` + host 侧仲裁路径锁 + `StorageBackendError { code }`
- [US-505 Tauri 本地文件存储](../stories/plugin/US-505-tauri-local-file-storage.md) — US-504 的 Tauri 半边；被 US-210 门禁的只有 AC#1 / #7，其余可独立交付
- [US-020 将 QueryCache 接入统一 Repository](../stories/core/US-020-querycache-repository.md) — 让 `SyncType.QueryCache` 从空操作变成生产真；两阶段（接线 → 缓存质量）；不 inherit US-203 AC#6
- [US-212 HTTP 远程适配器](../stories/adapter/US-212-http-adapter.md) — 远端权威 HTTP + 独立注册 sqlite 行缓存；**零前置**（US-020 已全关，两档发布门禁同时解除）；v1 不实现 Full changelog
- [US-213 HTTP 适配器 wire 级集成测试](../stories/adapter/US-213-http-wire-integration-test.md) — US-212 的验收补票：零依赖 `node:http` 参考后端 + 真实 fetch 打穿 transport；纯测试资产，**不改 `src/`**
- [US-214 HTTP 适配器浏览器端到端 demo](../stories/adapter/US-214-http-browser-demo.md) — `apps/` 下三个新 project：Angular 前端 + HTTP 参考后端（引擎见 US-216）+ playwright，**跨源**；两阶段（可跑通 → 自动化门禁）；唯一允许的产物改动是给协议文档补「跨源（CORS）」一节
- [US-021 QueryCache 远端适配器缺席时配置期 fail-fast](../stories/core/US-021-querycache-adapter-fail-fast.md) — 出自 US-214：库级 `sync` 少配 remote 时 QueryCache 查询**静默永挂**；在 `validateSyncStrategy` 里配置期拦下
- [US-022 QueryCache 远端行的列契约与缺列诊断](../stories/core/US-022-querycache-remote-row-contract.md) — 出自 US-214：`upsertMany` 的裸 SQL 写不过仓储，实体 `default` 不生效；补契约文档 + 落地前列集校验，**不做本地兜底**
- [US-215 条件请求被静默停用时给出可观测信号](../stories/adapter/US-215-conditional-request-silence.md) — 出自 US-214：跨源读不到 `ETag` 时 transport 静默降级；加可选诊断 hook，**不引入 console**、不改数据路径
- [US-023 QueryCache 远端变更的失效上报口与实时同步](../stories/core/US-023-querycache-remote-invalidation.md) — 出自 US-214：别的客户端改了数据，本客户端永不更新；三阶段（core 失效上报口 → HTTP 可选 SSE 通道 → demo 双页面收敛），**承接 US-212 AC#29**，失效粒度=整实体、通知不带行数据
- [US-024 PGlite 侧 QueryCache 远端行的列契约](../stories/core/US-024-pglite-querycache-row-contract.md) — US-022 的 PGlite 半边：`upsert_many_sql.ts` 落地前执行同一份列契约，缺列整批拒绝；共享的是契约语义与消息骨架，必填列判据按各后端 DDL 各自实现（uuid 主键与 `SET NULL` 外键列两处**故意不同**）
- [US-216 参考后端以 AiaoRX 引擎实现](../stories/adapter/US-216-server-side-rx.md) — 参考后端初始化 AiaoRX（pglite），七个协议端点改由 Repository / EntityManager 实现、SSE 由 AiaoRX 事件驱动，前后端共享 schema 模块；wire 逐字不变；单类收敛由 US-026 承接
- [US-026 实例级实体同步配置覆盖](../stories/core/US-026-instance-sync-override.md) — 按实例与实体整体选择同步配置，不修改共享元数据；前后端 HTTP demo 复用同一个实体类
- [US-027 实体操作权限模型](../stories/core/US-027-entity-permission-model.md) — 实体级 create/update/delete 逐操作声明 `'both' | 'system'`：公开写入口快速失败（不是防御边界，适配器 / 执行器层不判定）+ 全部系统表显式声明 + rx-model 三框架 UI 能力派生；四阶段交付（0 只读行查看 / A 声明与系统表 / B 公开写入口判定 / C UI 能力派生）
- [US-028 可排序实体](../stories/core/US-028-sortable-entity.md) — sortOrder + fractional indexing 从树形实体解耦到普通实体：core 排序语义 + rx-model 拖放持久化；排序域 = 分组字段组合（整表为空组合、NULL 值算一组），A～E 五阶段（D 分组排序域与跨组移动，E 三端 Todo 按 `completed` 分组手动排序）；依赖方向 tree → sortable，可排序字段强制非空；与 US-025 阶段 E 无先后约束
- [US-217 本地数据库一致性备份与恢复](../stories/adapter/US-217-local-database-backup-restore.md) — 对本地数据库生成带完整性校验的快照并恢复到兼容 adapter；不包含跨 adapter 迁移或外置文件本体
- [US-218 Supabase 远端启用 RLS 时的推送完整性](../stories/adapter/US-218-supabase-rls-push-integrity.md) — 出自 RV-022：业务表开 RLS 后，被策略过滤的删除仍写进 `rx_change`，其它端拉到幽灵 DELETE（SQL 回归 `rls-filtered-delete` 已复现，连 SELECT 都看不到的行同样中招）；三阶段（不写幽灵日志 + 日志与业务写配对 → 逐实体回执与被拒实体本地对齐 → 日志表收口与部署指引），阶段 B 以 US-220 为前置，不含租户与角色
- [US-220 Supabase 推送 UPDATE 的落库语义](../stories/adapter/US-220-supabase-update-push-semantics.md) — 推送把 UPDATE 当 `INSERT … ON CONFLICT DO UPDATE` 落库：只改部分列在 NOT NULL 列上报 23502，owner 型 RLS 下改自己的行、INSERT 比 UPDATE 窄的表上改别人的行都误报 42501；改走普通 UPDATE，单个 PR，US-218 阶段 B 的前置
- [US-221 OPFS 库在整页刷新后偶发打不开：上一个页面还占着同步访问句柄](../stories/adapter/US-221-opfs-reload-access-handle-race.md) — 三端 demo 走的 sqlite-wasm（OPFS）路径：刷新时上一个页面的 Worker 还占着库文件的同步访问句柄，`createSyncAccessHandle()` 抛 `NoModificationAllowedError`，VFS 不重试，应用起不来也不报错；有界重试（wa-sqlite 的 `OPFSCoopSyncVFS` 同一个 VFS，一并覆盖）+ 连接失败提示 + 确定性浏览器用例
- [US-223 Supabase 直写路径的 UPDATE 落库语义](../stories/adapter/US-223-supabase-mutations-update-semantics.md) — `mutations()` 修改经 `p_updates` 执行普通 UPDATE，修复 owner 型与共享编辑型 RLS 的 INSERT 误拒；仅直写返回服务器最终行，推送与原计数入口保留既有权限语义
- [US-224 Supabase 推送路径上级联删除的子行不写变更日志](../stories/adapter/US-224-supabase-cascade-delete-change-log.md) — 服务端触发器捕获实际 DELETE 的完整 `OLD`，RPC 在源日志后统一写入隐式日志；同批显式删除去重并保留客户端映射，最终回执按实际删除收口，混合批次不复活子行
- [US-225 Supabase 日志同步只对已登录身份开放，非 main 分支按所有者写入](../stories/adapter/US-225-supabase-sync-protocol-access-baseline.md) — anon 退出日志协议（拉取、推送、分支登记、存在性探针），非 main 分支由首个写入者认领，实时通知只带元数据；已登录用户之间的隔离归 [epic-015](epic-015-identity-scoped-sync.md)
- [US-909 会话录制回放与失败现场数据还原](../stories/future/US-909-session-replay-debugging.md) — owner 2026-10-01 决定 A / B / C 全做。阶段 A 六个 Playwright 配置（五个 web demo e2e + devtools 扩展 e2e）的 trace 改为 `retain-on-failure`；阶段 B 失败现场数据原样归档与导入（价值证据门禁已豁免；传输限制经主线程 IDB 第二连接绕开）；阶段 C 应用内 rrweb 录制插件与三框架组件（价值待证门禁已豁免）
- [US-104 rx-model 表单校验反馈与保存失败的展示](../stories/framework/US-104-validation-feedback.md) — 三端 EntityDetail 错误面板（US-526 AC#4 触发）
- [US-105 rx-model 表单字段错误提示与保存失败归因](../stories/framework/US-105-form-field-error-feedback.md) — 属性旁提示、错误摘要与定位、精准清理和保存重试；资产重名为复现入口，公共能力三端同义
- [US-910 数据国际化 / 本地化](../stories/future/US-910-data-i18n.md) — 生产方案采用 C-L；阶段 A 先验证同步启停公开入口与删除证据/合并扩展点，再做 Full/Filter 试点；HTTP QueryCache demo 不承担同步验收
- [US-911 客户端国际化 / 本地化](../stories/future/US-911-client-i18n.md) — UI 文案与 locale 状态：ICU 消息引擎（intl-messageformat）+ 三端 `useI18n()`；locale 状态须先比较现成 PersistedState 与非版本化实体方案，验证通知及历史边界；rx-model 去硬编码（默认 zh-Hans 目录随包发布）；阶段 D 目录走 QueryCache 分发、独立后置
- [US-025 核心包子系统按插件边界外移](../stories/core/US-025-core-plugin-extraction.md) — QueryCache / 跨 tab 网关 / 历史分支 / 推拉同步 / 树实体逐阶段外移为插件包；搬消费者不搬 changelog 原语；阶段 B 起前置 US-015 的 `plugin:*` 依赖解析
- [US-506 website 插件文档补齐（history / sync / querycache）](../stories/plugin/US-506-website-plugin-docs.md) — US-025 拆包三插件的文档站手册页、侧边栏导航与 typedoc 收录，含 flatten 重写坏链修复；`site-build` 已绿
- [US-030 实体元数据层的声明式存储约束](../stories/core/US-030-declarative-storage-constraints.md) — 四阶段A～D全部交付并Done：CHECK、条件唯一、双端区间排他、生成列/表达式索引及索引方法；最终完整affected、Tauri和8包严格覆盖率通过，见[验收](https://github.com/aiao-io/aiao-bom/blob/main/specs/021-bom-closure/closure-map.md)。
- [US-031 树形实体迁移到排序模块](../stories/core/US-031-tree-sortable-migration.md) — 三端 demo 的树改用新建的可排序树实体（`parentId` 分组；旧的四个树实体不改），新建、批量添加、删除提升子节点与拖放改走 US-028 排序模块；症状可复现（三处撞键），三端行为已分叉；A 新实体与创建类写入 → B 拖放与显示顺序；前置 US-028 阶段 A + D
- [US-226 Supabase 待拉数按记录计：一个事务一条](../stories/adapter/US-226-supabase-pull-count-records.md) — 本地待推数已按记录计；远端日志补记 `transactionId`、广播带上它、按记录重算，对端批量 10 条显示 1 条待拉
- [US-032 跨 Tab 增量 UPDATE 的活查询刷新](../stories/core/US-032-cross-tab-update-live-query.md) — where 字段不完整时回 SQL，避免冷缓存或残缺缓存下的 count 与 find 系查询静默过期；保留既有事件协议
- [US-037 全量推送按外键依赖排序：子实体声明在前时不再被拒并删掉本地行](../stories/core/US-037-push-order-by-foreign-key.md) — `push()` 按 `config.entities` 的声明顺序逐仓推，级联只带子仓；子实体声明在前时子行先到远端撞外键，被当终态拒绝并删掉本地行（真栈已复现）；改为一次级联覆盖全部仓库，单仓推连通分量；依赖图补上继承关系与复合外键；汇总计全关联仓的计数与失败
- [US-038 双向一对一的实体能开同步：同步层按可空外键断环](../stories/core/US-038-bidirectional-one-to-one-sync.md) — 两侧都持有外键的一对一在依赖图里成环，`Circular dependency` 让全库推拉失败（shop 夹具真栈已复现）；三阶段（依赖图强连通分量与客户端合批 → `rx_mutations` 延迟列 → 拉取补齐与端到端）；前置 US-037
- [US-228 多对多关联在 Supabase 上可同步：中间表按实体形状建表，关联行 id 由两端确定](../stories/adapter/US-228-supabase-many-to-many-sync.md) — 生成的中间表实体带 `id`，远端中间表是复合主键没有 `id`，关联推不上去；三阶段（确定性关联行 id → 中间表同步类型跟随两端 → DDL 契约与真栈）；前置 US-037
- [US-227 dev-rx-supabase 关系数据的推拉同步演示与端到端验收](../stories/adapter/US-227-supabase-relational-sync-demo.md) — demo 自有表，订单页演示一对多、多对一、多对多、双向一对一、级联删除与外键被拒，两身份远端 e2e；三阶段分别以 US-037、US-228、US-038 为前置
- [US-045 给已有实体加字段](../stories/core/US-045-add-columns-to-existing-tables.md) — 连接时补上能安全补的列，其余列出实体与列后报错；改正 Schema 迁移文档的示例与执行时机
- [US-046 应用级写入规则](../stories/core/US-046-app-write-rules.md) — 跨记录的业务规则一处声明，写入前检查、写入后核对，失败整批回滚；不是安全边界；立项池

> 拆分理由：PGlite 的 callback transaction 无法跨 IPC 序列化，需要一套 SQLite 路径不需要的事务 host 协议，
> 故 US-208 从 US-207 拆出。US-020 / US-212 / US-023 / US-213 / US-214 / US-021 / US-022 / US-215 / US-218 / US-220 保留在本 Epic 的历史范围内；Epic 归属按用户目标和当前范围维护，新增承诺需要同步目标与关闭条件。US-021 / US-022 / US-215 是
> US-214 的产出（约束 14 禁止 US-214 改 `src/`，故每条产物缺陷另开故事）。
> US-030 归本 Epic 而非 epic-001 / epic-005：那两个 Epic 都已 `Done`，不得持有未完成故事；
> 它从 BOM 领域 Epic（原 epic-009，已迁到 [aiao-bom](https://github.com/aiao-io/aiao-bom)）拆出，因为这四类约束能力与 BOM 场景无关，
> 埋在 BOM Epic 里会让它只能等 BOM 的驱动场景。

## 撤回的故事

owner 2026-12-31 决定小程序只支持微信，撤回一条并归档，编号不再复用，正文保留在 `requirements/archive/`：

- [US-211 多端小程序宿主（支付宝 / 抖音 / 百度 / QQ）](../archive/adapter/US-211-multi-miniprogram-platforms.md)：抖音与支付宝做到了开发者工具与 iOS 真机，Android 一直没有验证，仓库里没有登记使用方；继续维护要为每个平台单独准备设备与走查。它抽出的平台无关宿主契约留给微信继续用；两个平台的代码由 [US-251](../stories/adapter/US-251-miniprogram-wechat-only.md) 移除，在那之前的发布版本里仍然能用。重新立项的条件：有具名的使用方要上线某个平台，并能提供 Android 与 iOS 真机。

重新立项时新开编号，不把归档文件移回 `stories/`。
