---
id: ADMIN-US-246
title: 实体接入工作台：声明、启动期校验与数据模式升级
status: Done
priority: Medium
epic: ADMIN-EPIC-007
created: 2026-11-29
updated: 2026-12-24
tags: [admin, workbench, schema, customization, deployment, collaboration]
dependsOn: [ADMIN-US-217, ADMIN-US-218, ADMIN-US-227, ADMIN-US-238, ADMIN-US-239, ADMIN-US-242, ADMIN-US-250]
capabilities: [rx:US-012, rx:US-319, rx:US-313]
---

# 用户故事：实体接入工作台：声明、启动期校验与数据模式升级

## 作为/我想要/以便

**作为** 在模板上接入新业务的二次开发者，以及负责发布的部署者
**我想要** 注册的实体都进工作台，提交通道放不下的字段类型、加密字段与指向未注册实体的关联在启动时就报错；新增实体或收紧已有字段的约束之后，用一条部署命令把工作台升上去，本轮不支持的数据模式变更在提交前就被拦下；应用与工作台的数据模式不一致时界面说清楚该做什么
**以便** 新增的实体不会悄悄留在提交通道之外，本机工作台库因此可以下线；也不会因为应用与工作台有一边先升级就推送被拒、拉取报错却看不出原因

## 背景

- **D-29 改写（2026-12-06）**：不改 AC 与状态，只在交付阶段末段补一句口径。[需求深度评审](../../plans/requirements-review-2026-12-06.md)指出，清单编号已升到 2，「不发布改动了数据模式的版本」还不是发布入口上的可执行闸门，预演发布入口没有版本兼容比对；[D-29](../../decisions.md#d-29多标签页写入待确认请求与本机库下线按-git-的做法收口) 第 4 项定案：本地预演阶段不另加临时闸门，上线之后按传统做法由升级脚本把关，也就是步骤三的演练与登记。产品还没有上线，没有存量用户，临时闸门没有服务对象。
- **D-25、D-26 改写（2026-12-01）**：标题改为「实体接入工作台」，本故事是本机工作台库下线（[ADMIN-US-267](ADMIN-US-267-migrate-local-data-into-personal-space.md)）的前提，planning 夹具（项目、里程碑）在这里登记为工作台实体（AC#8）。没有「仅本机」的实体：注册清单就是工作台实体的声明，注册的实体都进工作台；含提交通道不支持的字段类型（JSON、数组、键值、大整数、二进制与加密字段）的实体由启动期校验直接报错，不静默降级为只在本机，扩展字段类型列在[后续需求](../../future-requirements.md)的候选（原「进空间 / 仅本机」二选一的声明与它的 AC 断言原位改写）。一个部署只有一个工作台，部署命令升级的就是它；自助创建取消（ADMIN-US-244 不交付），「清单随函数打包」的说法删去；「空间」读作工作台。依据 [D-25](../../decisions.md#d-25废除空间统一进共享工作台取消直接推送以压缩合并进入主干)、[D-26](../../decisions.md#d-26外壳减负顶栏只留全局入口分支进底部状态栏推送与拉取合成一个按钮修改独立成页)、[C12](../../collaboration-contract.md#c12统一工作台主干写入与压缩合并)，处置见[改动清单](../../plans/unified-workbench-tasks.md)。
- 交付阶段：阶段 7，顺序与出口见[计划](../../plans/sync-workbench-redesign-tasks.md#分阶段交付)；归属 [ADMIN-EPIC-007](../../epics/ADMIN-EPIC-007.md)。承接的旧验收：[ADMIN-US-101](../domain/ADMIN-US-101-replace-sample-domain.md) AC#1（注册步骤增加接入工作台的启动期校验），以及 ADMIN-US-101 里 planning 夹具只在本机工作台的部分（统一工作台改动清单「已交付故事的接替」）。旧故事保持 Done 留档，本故事交付时在对应旧 AC 旁注明接替关系。ADMIN-US-267（本机工作台库下线）以本故事、[ADMIN-US-247](ADMIN-US-247-team-space-search-dashboard.md) 与 [ADMIN-US-268](ADMIN-US-268-backup-restore-cloud-reconcile.md) 都已交付为前提（D-25 第 6 项）：planning 这类实体要先进工作台。
- 现状是两份手工维护的实体清单。三端 `apps/{angular,react,vue}/src/app/entities/workbench-entities.ts` 各导出 `ENTITIES`（本机库注册的全部实体）与 `COLLABORATION_ENTITIES`（工作台副本注册的实体，目前只有资产样例）。planning 夹具（项目、里程碑）只在第一份里。实体漏进第二份没有任何报错：它在本机库里可用，在工作台里不存在，也永远不会随推送离开设备。产品 README「接入一组新业务」把接入协作写成可选的第 7 步。
- 数据模式清单是 `schema/collaboration-schema.json`（当前编号 `schemaVersion` 为 1），内容是工作台实体的 `describeEntityFields()` 输出。三端各有 `schema-manifest.spec.ts` 断言一致，但仓库里没有生成它的脚本，也没有检查要求「内容变了编号必须提高」。`parseSchemaManifest()`（`packages/collaboration/src/schema.ts`）只接受 string、enum、uuid、number、integer、boolean、date 七种取值类型，bigint、binary、stringArray、numberArray、keyValue、json 会让整份清单被拒；它不看字段的 `encrypted` 标志。这些限制只在服务端解析清单时暴露，应用启动时不检查。
- 升级只有逐工作区的 `schema` 命令（`packages/collaboration/src/server/schemas.ts`）：调用者须有 manage，编号必须递增，主干全部记录要通过新清单的检查，否则拒绝并返回前 100 条不满足的记录与总数；成功后重建键索引，已有合并预览过期。界面没有入口；部署脚本 `server/bootstrap.ts` 只在可信初始化工作台时登记第一份清单。之后清单一变，工作台就停在已登记的那一份，要靠本故事的部署登记升级。
- 不一致时用户看不出该怎么办。客户端不比较数据模式：应用较新时，带新实体或新字段的推送在上传时被服务端以「实体不受支持」「字段不受支持」整批拒绝（`assertChangesFit()`）；应用较旧时，拉到含未注册实体的版本，平台 `importCommits()` 返回 `unsupported_entity`，协作包把它报成「本机历史与服务端不一致，无法导入远端提交」（`client/team-tasks.ts` 的 `importPage()`）。[ADMIN-US-227](ADMIN-US-227-sync-workbench-kernel-bindings-header.md) 已在内核的停用原因表里留了 `schema-mismatch` 及其两种文案（应用较旧：应用有更新，刷新页面后可用；应用较新：等部署方升级工作台，完成后自动恢复），判定由本故事接入，界面上不另写提示。
- 相关规则：D-09 第 4 条（校验由清单驱动）、D-13（planning 夹具）、D-25 第 6 项（本机工作台库先迁后下线）；契约 C08 与 C12（工作台内没有实体级读隔离）。

## 范围边界

### In Scope

- 实体声明：三端的注册清单就是工作台实体的唯一声明，注册即进工作台，没有「仅本机」；工作台副本注册的实体、数据模式清单与侧栏的实体菜单都从它派生，不再手工维护第二份清单。
- 三端启动期校验：注册的实体含提交通道不支持的字段类型或加密字段、单值关联指向不在注册清单里的实体，启动即报配置错误并指出实体与字段，不静默降级为只在本机。
- 本轮支持的数据模式变更只有两类：新增工作台实体；收紧已有字段的约束（必填、唯一等，按文档分两次发布）。第三类「给已有实体加可空字段」由 [ADMIN-US-292](ADMIN-US-292-nullable-field-on-existing-entity.md) 补上。
- 清单的生成命令与门禁：内容与声明不一致、内容变了而编号没提高，门禁失败；相对上一编号删了实体或字段、给已有实体加了不可空或必填的字段、改了字段的取值类型，同样失败并写明这类变更不支持。
- 部署命令：演练（只读预检工作台）与登记（升级工作台、留审计），接入发布流水线与回滚手册。
- 服务端收紧：清单拒绝加密字段；成员发起的 `schema` 命令一律拒绝，数据模式只由部署登记。
- 客户端与工作台数据模式不一致的双向处置：应用较新时只能浏览并说明工作台待升级；应用较旧时停拉取并提示刷新。
- 已有本机副本的结构升级：新增实体的表在升级后首次进入工作台时补建。
- 文档：产品 README「接入一组新业务」与部署手册的数据模式升级步骤；planning 夹具按文档接入工作台，成为工作台实体。

### Out of Scope

- JSON、数组、键值、大整数、二进制与加密字段进入提交通道：不在本轮，列在[后续需求](../../future-requirements.md)的候选。含这些字段的实体不能进工作台，启动期校验直接报错；没有「仅本机」的出路（本机工作台库下线之后也不再有仅本机的实体，ADMIN-US-267）。
- 由实体定义自动推导或迁移云端结构：不做。云端只存清单与记录，结构由清单驱动。
- 成员登记数据模式：不提供。升级只由部署命令执行；命令入口的 `schema` 命令对任何成员（含管理员）一律拒绝，界面也没有入口。
- 给已有的工作台实体加字段：不在本轮。平台不会自动加列，启用版本能力的库加列之后切分支与导入也没有验收。可空、非必填的字段已由 [ADMIN-US-292](ADMIN-US-292-nullable-field-on-existing-entity.md) 交付，旧副本的列由协作包补；不可空或必填的字段仍由清单门禁拦下。
- 删除工作台实体或字段（含把实体移出注册清单、换命名空间）、改字段的取值类型：不在本轮。新清单里没有的实体与字段会让主干上已有的记录全部成为结构违规、演练必然不通过，所以清单门禁直接拦下；确需下线某个实体时另立故事设计数据的去向。
- 替工作台修数据（回填必填值、去重等）：不做。收紧约束按文档分两次发布。
- 实体菜单与自定义页面的「所需权限」声明：[ADMIN-US-242](ADMIN-US-242-role-based-visibility.md)。
- 新实体在工作台的搜索与概览里的呈现：[ADMIN-US-247](ADMIN-US-247-team-space-search-dashboard.md)，随注册清单自动派生。
- 「从本机数据导入」的实体范围：[ADMIN-US-239](ADMIN-US-239-first-load-offline-import-local.md)，导入只读清单里的实体，范围随注册清单变化；这个入口在本机工作台库下线时删去。
- 本机工作台库的下线：[ADMIN-US-267](ADMIN-US-267-migrate-local-data-into-personal-space.md)，以本故事交付为前提。
- 审计页本身与部署身份的识别：[ADMIN-US-259](ADMIN-US-259-space-audit-log.md)。本故事保证审计数据能区分部署与成员，并在 259 的事件文案登记表里补「部署升级数据模式」一句。

### 前置的平台能力

- 已有，直接使用：字段描述的生成与严格解析 `describeEntityFields()`、`parseEntityFieldsDescriptor()`（[US-012](../../../../requirements/stories/core/US-012-field-semantic-metadata.md)）；`cloneEntityClasses()`；连接已有库时补建缺失的实体表（`packages/rx/src/AiaoRx.ts` 连接流程里的 `#ensureEntityTables`）；`AiaoRxOptions.migrations`；`importCommits()` 对未注册实体返回 `unsupported_entity`（[US-319](../../../../requirements/stories/collaboration/US-319-remote-commit-import.md)）；只读实例 `AiaoRxOptions.readOnly`（[US-313](../../../../requirements/stories/collaboration/US-313-read-only-checkout.md)），三端 EntityList 已按 `rx.readOnly` 关掉新增、编辑、删除；可写检出位挂上时表集指纹不符即按新结构整套重建（[US-314](../../../../requirements/stories/collaboration/US-314-writable-worktrees.md)）。
- 没有或未验证：启用了版本能力的已有本机库在加表之后切分支与导入是否正常，没有验收（加列不在本轮）；只读实例上导入、切分支与挂可写检出位能否执行，没有验收；EntityList 的外部只读入参是计划登记的平台缺口。[ADMIN-US-226](ADMIN-US-226-tech-validation-platform-gap-stories.md) 把加表与只读实例上的导入、切分支划给本故事在开工前自行验证，挂可写检出位随同一轮验证，做法见技术笔记与「交付阶段」。

## 验收标准

| #   | 前置条件                                                                                                                                                                                    | 操作                                                                                                                                 | 预期结果                                                                                                                                                                                                                                                                                                                                                                                 | 状态 |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 三端应用按文档各注册一个新实体（只用提交通道支持的字段类型），工作台已登记对应的数据模式                                                                                                    | 在工作台保存该实体的一条记录并推送；查看工作台侧栏、数据模式清单与工作台副本注册的实体                                               | 该实体出现在工作台侧栏与数据模式清单里，它的修改计入 ↑N 并随推送到达云端；工作台副本注册的实体、清单与侧栏的实体菜单都等于注册清单，没有手工维护的第二份清单；配置里没有「仅本机」的声明，注册的实体没有只在本机、不进提交通道的                                                                                                                                                         | ✅   |
| 2   | 四种错误配置各一份夹具：注册的实体含 JSON、数组、键值、大整数或二进制字段；注册的实体含加密字段（记录字段或单值关联）；单值关联指向不在注册清单里的实体；清单内容与按注册清单生成的结果不同 | 以前三种配置分别运行三端同名的启动校验用例；对第四种运行清单门禁，并另试一次「内容改了、编号不变」                                   | 前三种都在创建任何数据库实例之前抛出配置错误，错误写明实体名、字段名与原因，含不支持的字段类型时写明这类实体本轮不能进工作台；应用不带着错误配置继续运行，也不把这个实体降级为只在本机；第四种被门禁判为失败并指出差异；内容改了而编号不变同样判为失败                                                                                                                                   | ✅   |
| 3   | 工作台的主干有记录不满足新数据模式的约束                                                                                                                                                    | 部署者运行演练；再按发布流水线发布                                                                                                   | 演练不写入工作台；报告写明会升级、已是最新或不能升级，不能升级时列出前 100 条不满足的记录与字段及总数；退出状态非零；流水线停在演练这一步，线上的函数、三端产物与工作台的数据模式都没有变化                                                                                                                                                                                              | ✅   |
| 4   | 分两种情形：工作台的主干全部满足新数据模式；主干有记录不满足                                                                                                                                | 部署者运行登记命令两次，查看工作台的数据模式与审计；再拿一份编号与已登记编号相同、内容不同的清单运行一次                             | 满足时：第一次工作台升到新数据模式并留一条审计，执行者记为部署身份与发布标识，不是任何成员；第二次工作台没有变化，不新增审计。不满足时：工作台保持原数据模式并逐条报告，退出状态非零，不留审计。编号相同、内容不同的那次：报错并指出是哪个工作区，不写入，退出状态非零                                                                                                                   | ✅   |
| 5   | 只读成员与管理员各有一个有效会话；工作台的数据模式比部署清单低一个编号                                                                                                                      | 绕过界面直接向命令入口发送登记数据模式的命令：只读成员与管理员各发送一次部署清单本身；管理员再发送一份与部署清单不同、编号更高的清单 | 三次都被服务端拒绝，写明数据模式只由部署登记；工作台的数据模式、键索引与进行中变更请求的合并预览都没有变化                                                                                                                                                                                                                                                                               | ✅   |
| 6   | 应用的数据模式比工作台新（新版应用已发布，工作台尚未登记）；成员此前有 2 条未推送的修改                                                                                                     | 进入工作台，浏览实体页，尝试新增与推送；离线重开一次；随后部署者完成登记                                                             | 列表、筛选与详情照常可用；新增、编辑、删除入口停用，页面常驻写明工作台的数据模式待升级、暂时只能浏览、部署方升级完成后自动恢复、未推送的修改会保留；推送（同步按钮的推送态与「我的修改」页底部）保留、可聚焦并读出停用原因表里 `schema-mismatch` 的「等部署方升级工作台，完成后自动恢复」，不发请求；2 条修改仍在并计入 ↑N；离线重开后状态与提示不变；登记完成后不刷新即恢复写入口与推送 | ✅   |
| 7   | 应用的数据模式比工作台旧（工作台已登记新数据模式，页面还是旧应用）；成员有未推送的修改，主干有含新实体的新版本；同一浏览器另开着一个旧应用的标签页                                          | 点同步按钮拉取；然后刷新页面载入新应用，再拉取一次                                                                                   | 刷新前：同步按钮的「拉取」保留、可聚焦并读出停用原因表里 `schema-mismatch` 的「应用有更新，刷新页面后可用」，不发请求、不导入任何版本，本机修改与 ↑N 不变，另一个标签页不刷新即出现同样的提示；刷新后：拉取成功，新实体出现在侧栏，未推送的修改仍在原分支上                                                                                                                              | ✅   |
| 8   | 按更新后的文档把 planning 夹具（项目、里程碑）接入工作台，生成清单并登记；账号甲的设备在升级前已有工作台的本机副本，账号乙首次进入                                                          | 甲新建一个项目与一个引用它的里程碑，推送并按工作台的主干保护进入主干；乙拉取；甲再新建一个同名项目，推送并尝试让它进入主干           | 乙的侧栏有项目与里程碑，列表里有甲的两条记录，按所属项目筛选得到该里程碑；同名项目被数据模式的唯一约束检查拦下并定位到记录与字段，不进入主干；本机工作台库（下线之前）里 planning 与资产样例的既有用例照常通过；文档的步骤与实际改动逐条对应                                                                                                                                             | ✅   |
| 9   | 三端                                                                                                                                                                                        | 以 Angular、React、Vue 三个应用为目标运行同一份浏览器用例；三端各运行同名的启动校验用例                                              | 提示文案、停用原因、testid 与结果一致；任一端缺启动校验或缺提示即失败                                                                                                                                                                                                                                                                                                                    | ✅   |
| 10  | 已登记编号 2 的清单含资产与项目两个工作台实体；四份改动各一份夹具：删掉项目实体；删掉资产的一个字段；给资产加一个不可空的字段；把项目的一个字段改成另一种取值类型                           | 对每份改动提高编号后运行清单生成命令与清单门禁；另把项目实体换一个命名空间后再运行一次                                               | 五次都被判为失败，指出实体与字段，并写明这类数据模式变更本轮不支持；生成命令不写出新清单，指纹表不追加                                                                                                                                                                                                                                                                                   | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据（十条 AC 都已有证据，步骤一至四都已交付；下面的分步说明保留为交付记录：步骤一已交付——注册清单派生、启动期校验、清单的生成命令、指纹表与门禁、服务端清单拒绝加密字段；步骤二的判定、两种停用、常驻说明与旧标签页的刷新提示已接入并有单测，React 两个项目的浏览器用例在 CI 上通过（按 D-30 只在 React 上验收），AC#6、AC#7 各剩一段浏览器层做不出的前置或步骤；步骤三涉及收回成员的 `schema` 命令与部署身份登记，按 ADMIN-EPIC-009 等独立安全评审与「待产品负责人确认的决策」之后再做；步骤四的 planning 接入随步骤一的派生一起生效，清单已升到编号 2，文档已逐条对应，AC#8 的同名项目用例在 CI 上通过）：

- 复验入口：协作包 `pnpm nx run-many -t test lint build-server -p admin-collaboration`；三端 `pnpm nx run-many -t test lint -p rx-admin-template-react rx-admin-template-angular rx-admin-template-vue --parallel=1`；清单 `pnpm nx run rx-admin-template:schema-manifest-check`（门禁）与 `pnpm nx run rx-admin-template:schema-manifest-test`（生成命令的夹具用例），生成用 `pnpm nx run rx-admin-template:schema-manifest`；全栈 `pnpm nx run rx-admin-template-fullstack-e2e:e2e --skip-nx-cache -- --project=react --project=react-en schema-rollout space-entities space-routes`。
- 步骤一的开工验证（通过）：启用版本能力的已有工作台副本加表之后切分支、导入、放弃修改与挂上已有工作树都正常。PGlite：`packages/collaboration/src/client/schema-upgrade.spec.ts` 的「ADMIN-US-246 开工验证：已有工作台副本加表之后」一组；sqlite-wasm（浏览器，IndexedDB）：仓库根 `packages/rx-adapter-sqlite-wasm/src/__tests__/existing-db-new-entity.spec.ts` 的「启用了版本能力的既有库补建新实体表之后」一组。观察：sqlite-wasm 上切过分支的实例断开之后，同一页面紧接着重开要稍等才拿得到写锁（`AiaoRxSystemMigrationLockError`），工作台副本的打开例程已有 `retryBusy` 覆盖，用例按同样的口径重试。
- 步骤二的开工验证（通过，PGlite）：本机库可写、工作台副本以 `AiaoRxOptions.readOnly: true` 同时打开时，副本上导入、切分支与挂上已有的可写检出位都能执行，实体的写入口以 `AiaoRxReadOnlyError` 拒绝，本机库的分支与版本不受影响：`packages/collaboration/src/client/read-only-copy.spec.ts` 的「导入、切分支与挂上已有的可写检出位都能执行……」。
- 步骤二的接线：内置编号经 `CollaborationOptions.schemaVersion` 交给协作界面（三端 `pages/space-page.*` 传 `WORKBENCH_SCHEMA_VERSION`，三端 `space-page.spec.*` 的「把应用内置的数据模式编号交给协作界面（ADMIN-US-246 步骤二，三端同名用例）」），内核 `registerAppSchemaVersion()` 交给控制器；比对在 `src/client/schema-gate.ts` 的 `schemaDirection()`，控制器 `schemaDirection()` 取内置编号对工作台当前编号（离线时取上次在线读到的），内核的停用原因现场改读它（`schema` 不再写死 `ok`）。打开工作台副本时内核按比对结果交出只读开关（`openTeamDatabase()` 原样交给工厂），只读与比对不符时 `reopenSpace()` 重开一次。`teamDatabaseOptions()` 与三端工厂接收只读开关——协作包 `src/client/team-database.spec.ts` 的「工作台副本的打开选项（ADMIN-US-246）」一组，三端 `rx/team-database.spec.ts` 的「协作包给的打开选项原样交给配置……」。只比编号：编号相同而清单内容不同（绕过清单门禁）时的指纹比对未做。
- AC#6 ✅（浏览器层按 D-30 只在 React 上验收）：单测——协作包 `src/client/sync-workbench.spec.ts` 的「应用与工作台的数据模式比对接入内核（ADMIN-US-246 步骤二，AC#6、AC#7）」一组（推送停用并写明 `schema-mismatch` 的下一步、↑N 不变、登记完成后恢复、只读与比对不符时重开一次、打开时按比对交出只读开关），`src/client/controller.spec.ts` 的「应用与工作台的数据模式比对（ADMIN-US-246 步骤二）」一组（比对、重开之后回到原分支且修改都在），`src/client/schema-gate.spec.ts`（说明条的文案、方向与中英文），`src/client/mount.spec.ts` 的「应用与工作台的数据模式比对（ADMIN-US-246 AC#6、AC#7）」一组（工作台布局里的 `workbench-schema-notice`）。浏览器用例 `packages/collaboration/e2e/shell/schema-rollout.spec.ts` 的「应用比工作台新……（AC#6，按 D-30 只在 React 上验收）」在 GitHub Actions「Admin React e2e」上 `react`、`react-en` 两个项目通过（夹具让工作台落后一个编号、`/__schema-register` 模拟部署方登记）：只能浏览、常驻说明、「我的修改」页底部推送读出 `schema-mismatch` 的下一步、离线重开不变、登记之后不刷新即恢复新增入口。升级前就有 2 条未推送修改的设备：同一份构建里换不了内置编号，内核新增测试时限 `app-schema-version`（`src/client/schema-gate.ts` 的 `appSchemaVersion()`，生产页面不挂即取应用声明的编号；单测 `src/client/schema-gate.spec.ts` 的「应用内置编号的测试替身……」），用例先以旧应用（编号与工作台相同）保存 2 条，再刷新载入新应用：`e2e/shell/schema-rollout.spec.ts` 的「升级前就有 2 条未推送修改的设备载入新应用（AC#6 的前置）……」断言只能浏览、2 条仍在且 ↑N 为 2、「我的修改」页底部推送读出 `schema-mismatch`、离线重开不变、登记之后不刷新即恢复写入口与推送且 ↑N 仍是 2；在运行 47688127448 的 `react`、`react-en` 两个项目通过。
- AC#7 ✅（浏览器层按 D-30 只在 React 上验收）：单测——同上 `sync-workbench.spec.ts` 一组（拉取停用并写明「应用有更新，刷新页面后可用」，推送不停；云端又有待拉取的版本时同步按钮停在推送）、`controller.spec.ts` 一组（应用较旧时首次载入停下、不导入任何版本）、`schema-gate.spec.ts` 的「标签页之间广播内置编号……」一组与 `mount.spec.ts` 里旧标签页的刷新提示（`schema-reload-prompt`）。浏览器用例 `e2e/shell/schema-rollout.spec.ts` 的「应用比工作台旧……（AC#7……）」与「旧标签页的刷新提示……（AC#7……）」在同一次 CI 运行里 `react`、`react-en` 通过（另一个标签页不刷新即出现同样的说明、「检查更新」停用并读出原因、推送照常、↑N 不变；刷新提示由另一个标签页在同一通道上广播更高的编号触发）。「刷新后载入新应用再拉取」一段借同一个测试时限：`e2e/shell/schema-rollout.spec.ts` 的「旧应用的页面在工作台登记新数据模式后拉取停用，刷新载入新应用再拉取……」——旧应用的页面在部署方登记之后出现 `app-older` 说明，主干随即多出一个含项目的版本；刷新载入新应用后说明消失，拉取成功，分支仍停在原分支、1 项未推送修改原样留着，切到「主干」后项目出现在列表里；在运行 47692659198 的 `react`、`react-en` 两个项目通过。新实体的侧栏项来自注册清单（AC#1），同一份构建里新旧应用都有它，「刷新后新实体出现在侧栏」按刷新后侧栏有项目、主干上有它的记录断言。`importPage()` 里 `unsupported_entity` 的报错文案未改（应用较旧时拉取先被 `schema-mismatch` 停用，走不到导入）。
- AC#1 ✅（浏览器层按 D-30 只在 React 上验收）：三端 `entities/workbench-entities.ts` 只剩注册清单 `ENTITIES`（`COLLABORATION_ENTITIES` 删去），工作台副本（`rx/team-database.ts`）、侧栏「数据」组（`shell/workbench-menu.*`）与所需权限声明的目标都从它派生；三端 `rx/team-database.spec.ts` 的「实体是业务实体的克隆……」、`shell/workbench-menu.spec.*` 的「工作台菜单：「数据」组是工作台库里的实体……」、`entities/schema-manifest.spec.ts` 的「注册清单就是工作台实体的唯一声明……」「注册的每个实体在协作界面都有标签……」。全栈 `e2e/shell/schema-rollout.spec.ts` 的「注册的实体就是工作台实体……（AC#1）」在运行 47692659198 的 `react`、`react-en` 两个项目通过；按 D-30 Angular、Vue 不作放行条件。
- AC#2 ✅：前三种——协作包 `src/channel-entities.spec.ts` 的「注册实体进提交通道的启动期校验（ADMIN-US-246 AC#2）」一组；三端同名用例 `app-config.spec.ts` 的「注册实体进工作台的启动期校验（ADMIN-US-246 AC#2，三端同名用例）」一组，其中「注册清单有误时本机库与工作台副本的模块一导入就失败……」断言错误在创建任何数据库实例之前抛出；声明校验只有一个入口 `validateWorkbenchDeclarations()`（`src/space-features.ts`，`src/space-features.spec.ts` 的「工作台声明的启动期校验入口……」）。第四种与「内容改了、编号不变」——产品根 `scripts/schema-manifest.spec.mjs` 的「AC#2 第四种……」、协作包 `src/schema-lock.spec.ts` 的「门禁：清单与按注册清单生成的结果不同时失败并指出差异……」。服务端清单拒绝加密字段：`src/schema.spec.ts` 的「拒绝加密的记录字段与单值关联……」。
- AC#3 ✅：演练整笔回滚、不写工作台：`src/server/repository.ts` 的 `registerSchema()`（`dryRun` 时在事务里执行后抛出回滚）；主干不满足时报出不能升级、前 100 条违规与总数、工作台保持原编号、不写审计：真实 PostgreSQL 上 `src/server/repository.integration.spec.ts` 的「主干有记录不满足新数据模式时（ADMIN-US-246 AC#3、AC#4 的不满足情形）……」（101 个项目缺必填的编码，报告 100 条、总数 101，演练与登记各一次）；退出状态非零：`src/server/bootstrap-task.ts` 的 `schemaExitCode()`（单测 `src/server/bootstrap-task.spec.ts` 的「数据模式演练与登记的退出状态……」），`bootstrap.ts --schema-dry-run` 以它设退出状态；流水线停在这一步：发布流水线第 4 步先跑 `schema-dry-run` 再跑 `schema-register`（`deploy/scripts/deploy-local.mjs`），非零退出即第 4 步失败、按补偿换回函数。GitHub Actions「Admin deploy acceptance」运行 47688155534 的第 2 步里部署的第 4 步演练与登记都跑通（报告为已是最新），失败即停演练在第 4 步注入失败时 current、函数链接与三端页面都仍是上一个发布。集成用例在本机 Docker 上的 PostgreSQL 运行（`npx vitest run -c vitest.integration.config.mts src/server/repository.integration.spec.ts -t "ADMIN-US-246"`）。
- AC#4 ✅：满足时登记升到新编号、留一条执行者为部署身份 `deploy:<发布标识>` 的审计，重跑为已是最新、不再写审计；编号相同、内容不同时以 `idempotency` 拒绝并写明工作区（`details.workspace`）：`src/server/repository.integration.spec.ts` 的「部署时演练与登记数据模式（ADMIN-US-246 AC#3、AC#4）……」；不满足时保持原编号、逐条报告、退出非零、不留审计：同上 AC#3 的集成用例。部署流水线里同一发布的登记报告为已是最新：运行 47688155534。
- AC#5 ✅（按 D-30 只在 React 上验收）：`e2e/shell/schema-rollout.spec.ts` 的「绕过界面登记数据模式：只读成员与管理员各发一次部署清单本身、管理员再发一份编号更高的不同清单……（AC#5……）」——三次都以 403 `forbidden`「数据模式只由部署登记」拒绝，工作台的数据模式编号与 `spaceSnapshot()`（主干头、分支、版本与进行中变更请求的合并预览）都不变；在运行 47688127448 的 `react` 项目通过（用例不带 `@bilingual`）。键索引是私有表、浏览器读不到：服务端在守卫处先拒绝、不进重建（`src/server/schemas.ts` 的 `schemaGuards()`，单测 `src/server/schema-flow.spec.ts`）。
- AC#8 ✅（浏览器层按 D-30 只在 React 上验收）：planning 夹具已随注册清单进工作台，清单升到编号 2（`schema/collaboration-schema.json`，指纹表 `schema/collaboration-schema.lock.json` 记编号 1 与 2），三端协作标签补了项目与里程碑；产品 README「接入一组新业务」第 7、8 步写明部署登记、两种比对方向与协作用例的位置，三端 `planning-entities.ts` 的说明改为注册即进工作台。同名项目被唯一约束拦下的浏览器用例 `e2e/shell/schema-rollout.spec.ts` 的「planning 的项目名受数据模式的唯一约束……（AC#8……）」与推送进入主干、其他成员看得到的 AC#1 用例在同一次 CI 运行里 `react`、`react-en` 通过。「升级前已有本机副本的设备」：AC#7 的刷新用例里同一台设备在旧应用下已有工作台副本与分支，登记带 planning 的数据模式、刷新载入新应用后拉取到含项目的主干版本，项目出现在列表里（运行 47692659198）。「本机工作台库（下线之前）里 planning 与资产样例的既有用例照常通过」一句随 ADMIN-US-267 本机工作台库下线不再适用，三端应用的既有用例已搬进全栈基座。
- AC#9 ✅（按 D-30 只在 React 上验收）：步骤一的三端同名单测齐（`app-config.spec.ts`、`entities/schema-manifest.spec.ts`、`rx/team-database.spec.ts`、`shell/workbench-menu.spec.*`）；浏览器用例 `e2e/shell/schema-rollout.spec.ts` 带 `@bilingual`，在运行 47692659198 的 `react`、`react-en` 两个项目整份通过；Angular、Vue 的浏览器用例按 D-30 不作放行条件，三端同名的启动校验单测照常在三端运行。
- AC#10 ✅：产品根 `scripts/schema-manifest.spec.mjs` 的「AC#10：删实体、删字段、给已有实体加不可空的字段、改取值类型、换命名空间……」（生成与门禁各一次，清单与指纹表逐字节不变）；协作包 `src/schema-lock.spec.ts` 的「本轮不支持的数据模式变更（ADMIN-US-246 AC#10）」一组。
- 实现说明：内置编号是三端 `entities/workbench-entities.ts` 的 `WORKBENCH_SCHEMA_VERSION`（三端文件逐字相同），生成命令以它为清单编号；指纹是 `entities` 规范化 JSON 的 SHA-256，形状只记记录字段（普通属性与单值关联的外键，关联记作「外键取值类型 -> 目标实体」），一对多关联与计算属性不计，新增实体带来的反向关联因此不算给已有实体加字段。

## 交付阶段

1. 步骤一，声明与门禁：工作台实体由注册清单派生、启动校验、清单生成命令与指纹表（含本轮不支持的变更）、清单拒绝加密字段。对应 AC#1、AC#2、AC#10。开工前先验证启用版本能力的已有本机库加表之后切分支、导入、放弃修改与挂上已有工作树是否正常（见技术笔记「本机库的结构升级」「工作树」），不通过则整条故事暂停。
2. 步骤二，客户端判定：内置编号、工作台编号的读取与离线缓存、两种停用与常驻说明、旧标签页的刷新提示。开工前先验证只读实例上的导入、切分支与挂可写检出位（见技术笔记「客户端判定与呈现」）。对应 AC#6、AC#7。
3. 步骤三，部署升级：演练与登记两种模式、流水线两步与回滚说明、收回成员的 `schema` 命令。对应 AC#3～AC#5。
4. 步骤四，planning 接入工作台与文档。对应 AC#8。

四步可以分开合入，每一步都把对应用例补进 AC#9 的三端用例；步骤二与步骤三都合入之前，不发布改动了数据模式的版本。[D-29](../../decisions.md#d-29多标签页写入待确认请求与本机库下线按-git-的做法收口) 第 4 项：数据模式升级不另加临时发布闸门，本地预演阶段不为编号变化在预演发布入口（`deploy/scripts/deploy-local.mjs`）另加兼容比对；上线前由步骤三的升级脚本（演练与登记）把关。全部 AC 通过后故事才标 Done。

## 技术笔记

**声明与派生**

- 声明就是注册清单：三端 `entities/workbench-entities.ts` 的 `ENTITIES`。配置里不另加「进工作台 / 仅本机」的字段：D-25 之后没有仅本机的实体，二选一只剩一个取值。[ADMIN-US-242](ADMIN-US-242-role-based-visibility.md) 的声明表（三端 `app.config.json` 的 `spaceAccess`，键名以 242 为准）只管所需权限，本故事不往里加字段，只沿用它的校验入口。
- 三端 `entities/workbench-entities.ts` 今天内容逐字相同，手工维护两个数组。`ENTITIES` 仍是注册清单，工作台副本用的就是它，`COLLABORATION_ENTITIES` 删去。它今天的引用方改用 `ENTITIES`：三端 `rx/team-database.ts` 与 `rx/team-database.spec.ts`、`entities/schema-manifest.spec.ts`、`pages/team-editor.spec.*`（协作页编辑区的用例，若已随 [ADMIN-US-228](ADMIN-US-228-terminology-switch-e2e-migration.md) 改名则按新名）。
- 本机工作台库下线之前，注册的实体同时注册在本机库（`/local/…` 子树）与工作台副本；下线之后只有工作台副本（ADMIN-US-267）。工作台侧栏的「数据」组由工作台副本注册的实体经 `visibleEntityEntries()` 生成（[ADMIN-US-238](ADMIN-US-238-team-space-entity-pages.md)），注册清单变了菜单随之变，不另建菜单配置。

**启动期校验**

- 协作包新增一个与框架无关的纯函数（建议 `src/channel-entities.ts`，不放 `client/`：生成命令与服务端测试也要用），由 ADMIN-US-242 在 `src/space-features.ts` 导出的声明校验入口一并调用，三端只调一个入口。入参是注册的全部实体，依次检查：记录字段取值类型在 `schema.ts` 的 `supportedValueTypes` 之内（引用同一份常量，不另抄一份）；记录字段与单值关联的 `encrypted` 为 false；单值关联的目标实体也在注册清单里。任一项不满足抛配置错误，消息含「命名空间/实体名」、字段与原因；含不支持的字段类型时写明这类实体本轮不能进工作台，不提供把它降级为只在本机的出路（AC#2）。
- 调用点放在注册清单的导出处：三端 `entities/workbench-entities.ts` 导出 `ENTITIES` 之前先调用校验——校验要同时拿到实体元数据与配置，`app-config.ts` 不导入实体，而这个文件两样都能拿到。本机库（`rx/setup_rx.ts`，下线之前）与工作台副本（`rx/team-database.ts`）都从它取清单，所以不论先打开哪一个库，校验都已在建库之前执行。三端各一份同名用例，与 ADMIN-US-242 在 `app-config.spec.ts` 里的声明正负例放在一起，用夹具实体断言 AC#2 的前三种错误与「没有创建数据库实例」。坏配置进不了发布产物，所以 AC#2 的证据是三端单测加协作包单测，不是浏览器用例。
- 三端没有统一的配置错误页。本故事只要求错误在建库之前抛出、在控制台与测试里可读，应用不带着错误配置继续运行；不新增错误页。

**清单的生成与门禁**

- 今天清单靠手工生成。新增一条生成命令（挂在产品根 `project.json`），输出与三端 `schema-manifest.spec.ts` 的断言同源；实现方式自定，要求三端生成结果逐字相同。
- 清单旁新增一份只追加的指纹表（建议 `schema/collaboration-schema.lock.json`，每个编号记内容指纹，以及工作台实体清单与各实体的字段名与取值类型，不记约束）。内容变了而编号没提高时，生成命令与三端一致性用例都失败。
- 本轮不支持的变更由生成命令对照指纹表里最高的那个编号拦下（AC#10）：少了实体（含移出注册清单、换命名空间）、已有实体少了字段、多了不可空或必填的字段、字段的取值类型变了，都报错并指出实体与字段，不写出新清单、不追加指纹。只改约束（必填、唯一、枚举取值等）与新增实体通过，由演练判定存量数据满不满足。
- 三端把清单的编号打进产物（只读 `schemaVersion`，不带实体全文），供运行时比较。

**部署命令**

- `server/bootstrap.ts` 今天有四种模式：`--migrate`、`--service-password`、`--archive-audit` 与默认的初始化，都以迁移所有者连接（`ADMIN_OWNER_DATABASE_URL`）执行。新增演练与登记两种模式（名称实现时定），Nx 目标的写法同 `admin-collaboration:audit-archive`，清单取 `ADMIN_SCHEMA_FILE`。
- 逐工作区一个事务（部署里只有一个工作区，命令仍按工作区逐个推进，不假设只有一个），加锁与 `schema` 命令相同（治理行 `FOR UPDATE`）。校验与键索引重建复用 `server/schemas.ts` 的 `violations()` 与 `run.effects.reindex`，不另写一套。工作台编号高于清单编号时不动并报告；相等时比对内容，不同即报错；编号可以跨级（1 → 3），清单表 `admin_private.schemas` 只追加。
- 审计：今天 `schema` 命令的审计执行者是发起的成员。部署登记写同一种审计动作，执行者记为部署身份，格式沿用 [ADMIN-US-248](ADMIN-US-248-space-scale-quota-retention.md) 设置配额时定下的写法（固定前缀 `deploy:` 加发布 ID；审计表的 `actor_id` 是文本列，没有外键）；详情带改前与改后的数据模式编号，不收录清单全文（沿用 `engine.ts` 的 `auditExcluded`）。ADMIN-US-259 的审计页按前缀识别部署身份、显示为「部署方」；本故事在它的事件文案登记表里，给 `schema` 的渲染函数补「部署升级数据模式」一句。
- 登记要走仓储的同一条写回路径（`CollaborationRepository`）：版本行加一并广播 `schema` 类别的 `changed`（`server/signal.ts`），在线客户端据此重读工作台的数据模式。脚本不能绕过这一步直接改表。
- 登记要读工作台主干的全部记录。脚本跑在 Node 上，不受 Edge Function 限额约束；成员的 `schema` 命令收回之后，Edge 里没有全量读取主干的命令路径。
- 规模：一个部署只有一个工作台，演练与登记都读一遍主干全部记录并输出进度；登记中断后重跑时已是最新的不动、不留审计（即 AC#4 的第二次）。「原子切换」到「登记完成」之间应用比工作台新的窗口只与主干记录数有关，耗时写进部署手册。
- 不新增迁移：清单表、键索引与审计表的结构不变。

**发布流水线与回滚**

- `deploy/scripts/deploy-local.mjs` 现有 8 步（迁移 → 专用角色口令 → 函数 → 初始化 → 三端构建 → 发布目录 → 健康检查 → 原子切换）。演练放在「迁移」之前，不通过即停，线上没有任何变化；登记放在「原子切换」之后。
- 登记放最后的理由：清单只追加、不能回退。放在前面时，后续任何一步失败都会留下「工作台已升级、应用还是旧的」，旧应用拉取停用且刷新也没用。放在最后，切换与登记之间（时长见上一节「规模」）新应用对工作台处于「比工作台新」，按 AC#6 只能浏览，登记完成时自动恢复。
- `failure-drill`、`deploy/scripts/pipeline.spec.mjs` 的步骤数随之更新，[ADMIN-US-217](ADMIN-US-217-production-deployment-operations.md) AC#2 复验。
- 回滚：登记之后把应用回滚到登记之前的版本，工作台对旧应用就是「比工作台旧」，拉取停用直到重新发布新应用。写进 `deploy/README.md` 的回滚预案。
- 演练不通过时，整次发布不开始，不提供跳过演练强行登记的参数：强行登记之后新应用对工作台只能浏览，界面没有修数据的路径。文档因此要求收紧约束分两次发布：先发布不收紧的数据模式与界面，把数据补齐，再发布收紧的数据模式。
- 演练到登记之间工作台仍在照常合并。收紧约束的那次发布，可能在演练通过之后又有不满足新约束的记录进入主干，登记时被拒，新应用对工作台就停在「比工作台新」、只能浏览。登记失败不自动回滚：部署报告列出失败原因与不满足的记录，手册给出两条人工出路，由部署者按影响面选择：按回滚预案退回上一版应用，或保留新应用、让工作台暂时只能浏览直到补齐数据后重跑登记。
- 以上两条按推荐写成，登记在计划「待产品负责人确认的决策」的「实施口径 · 实体接入、搜索与概览」一组。

**服务端收紧**

- `parseSchemaManifest()`：记录字段或单值关联的 `encrypted` 为 true 时拒绝，错误定位到实体与字段。现有清单全部为 false，存量不受影响。平台的修改单元里加密列只带落盘密文（`packages/rx-plugin-working-tree/src/commit/commit-codec.ts` 校验加密列的取值是密文信封），导入核对前像时跳过加密列（`working-tree/import-precondition.ts`）；加密字段进通道后服务端只看到密文，既检查不了必填与唯一，也做不了字段级合并。
- 收回成员的 `schema` 命令：`schemaGuards()` 对任何成员一律拒绝（错误码 `forbidden`，消息写明数据模式只由部署登记），不再看 manage。本故事之后界面没有登记入口，成员路径能做的只是把工作台提前升到部署清单，与部署登记重复，还要在 Edge 里全量读取主干；收回之后数据模式只有部署一个来源，「工作台的数据模式一定是某个已发布的部署清单」成立，客户端按编号比较才有意义。登记步骤（校验、写清单、重建键索引、预览过期）从 `server/schemas.ts` 抽出给部署命令复用。`server/schema-flow.spec.ts` 里现有以成员身份发 `schema` 的用例改为断言被拒，非资产清单的升级用例改经仓储的部署登记入口跑，测试照旧经 `EngineOptions` 注入夹具清单。

**客户端判定与呈现**

- 比较的两边：应用内置的编号，与工作台当前编号（`admin_workspaces.schema_version`，即团队页摘要的 `schemaVersion`，`CollaborationController` 已在读）。内置大于工作台为应用较新，小于为应用较旧；相等时再比对内容指纹（工作台的清单经 `CollaborationReader.schema()` 读 `admin_schemas`），不同按应用较旧处理（停拉取，停用原因仍是 `schema-mismatch`），并在控制台报配置错误。这种情形刷新解除不了：刷新载入的仍是同一份内置编号与指纹，真实原因是部署方发布的清单内容变了而编号没提高（绕过了清单门禁）。所以常驻说明不写「刷新页面后可用」，改写「工作台的数据模式与应用内置的不一致，请联系部署方核对」。
- 工作台编号的上次已知值随本机副本保存，离线沿用：ADMIN-US-239 已让数据模式清单随本机副本落盘（按编号存），当前编号与它存在一起。`schema` 类别的实时通知到达、重连、回到前台时重读（属元数据自动刷新，C07）。
- 接入 ADMIN-US-227 的停用原因 `schema-mismatch`：应用较新时停推送，较旧时停拉取，优先级按该故事的停用原因表。应用较旧时首次载入工作台同样被拦下，不导入部分版本；`importPage()` 里 `unsupported_entity` 的报错文案同步改为刷新提示。
- 应用较旧时不停推送：服务端按工作台的数据模式校验上传，不通过时照常返回原因。云端同时有待拉取的版本时，同步按钮与「我的修改」页底部停在推送，不停在用不了的拉取上（D-26 修订 2026-12-24「应用较旧时的同步按钮」，平时先拉取的次序不变；做法同 [ADMIN-US-236](ADMIN-US-236-local-copy-self-check-repair.md) 的本机副本需要修复）；推送也因没有编辑权、分支已合并等停用时不让位，读出「应用有更新，刷新页面后可用」。理由：两处用同一个判定，停在拉取上等于把推送也藏起来。
- 应用较新时停写入口：EntityList 没有外部只读入参。平台交付之前的做法是把工作台副本以 `AiaoRxOptions.readOnly: true` 打开——三端 EntityList 已识别它（`packages/rx-model/src/entity-capabilities.ts` 的 `read-only-instance`）；工作台升级后以可写方式重开。只读实例上 `importCommits()` 与切分支能否执行没有核对过；另外 `AiaoRxOptions.readOnly` 的说明写明，同一个类同时登记在只读实例与可写实例上时（核心系统实体每个实例都登记），`AiaoRxBranch.find()` 这类静态调用落到可写的那个，而本机工作台库下线之前页面上可能同时开着本机库，history 与 working-tree 里经静态调用读写系统实体的路径可能落到本机库。按 ADMIN-US-226 的划分，这两点由本故事在步骤二开工前验证（本机库与只读工作台副本同时打开）；不能执行时改为「应用较新时拉取也停用」并在提示里写明。
- 常驻说明由内核状态驱动，三端工作台布局各用原生组件渲染同一个 testid；不依赖 EntityList 自带的只读文案。文案进协作词条表，中英文各一份。
- 旧标签页：在 [ADMIN-US-250](ADMIN-US-250-local-consistency-multi-tab-undo-boundary.md) 的跨标签页通道上广播本页的内置编号，编号较低的一方显示刷新提示。新旧两个应用同时连着同一个本机库时，旧应用改数据不安全，由 [ADMIN-US-292](ADMIN-US-292-nullable-field-on-existing-entity.md) AC#8 把旧页转为只读：新应用以可写方式打开过这份副本之后才转，在那之前只提示先刷新。推送不受影响，仍按上面「应用较旧时不停推送」。

**本机库的结构升级**

- 新增实体：平台在连接已有库时补建缺失的实体表，AC#8 里甲的设备走这条路径。
- 给已有实体加字段不在本轮：平台不会自动加列，要靠 `AiaoRxOptions.migrations`，启用版本能力的库加列之后切分支与导入也没有验收。可空字段后来由 [ADMIN-US-292](ADMIN-US-292-nullable-field-on-existing-entity.md) 用这条路交付（`teamDatabaseOptions()` 自带补列的迁移），其余仍由清单门禁拦下。
- 启用了版本能力的库在加表之后切分支、导入、放弃修改是否正常，没有验收；ADMIN-US-226 不在十项验证里做，划给本故事。本故事开工的第一步先验证「加表」，通过才继续。

**工作树（[ADMIN-US-260](../../archive/collaboration/ADMIN-US-260-worktree-parallel-editing-management.md)，已随 D-38 撤回）**

- 可写检出位的登记行记着开它时那套表的指纹：成员实体的结构并上各插件建表集钩子的指纹（`packages/rx/src/AiaoRx.ts` 的 `worktreeTableSetFingerprint()`）。新增实体后指纹不符，工作树下次挂上时 `mount()` 在同一笔事务里按新结构整套重建，分支上的修改从变更日志重放回来（`packages/rx-plugin-working-tree/src/checkout/worktree-manager.ts` 的 `#rebuild`）。步骤一的开工验证同时覆盖：一个带未推送修改的工作树在加表之后挂上成功、修改逐条不变。
- 工作树标签页在应用较新时的浏览限制与打不开页随 ADMIN-US-260 撤回（[D-38](../../decisions.md#d-38撤回受阻的五条故事并归档)）取消。
- 叠不上新结构的增量（新加没有默认值的必填列、列改名）让重建失败，报 `schema_rebuild_failed`，检出位原样，主工作树切到这条分支同样会失败。本轮只承诺新增实体，走不到这一步；[ADMIN-US-292](ADMIN-US-292-nullable-field-on-existing-entity.md) 放开加列时只收可空字段，与「收紧约束分两次发布」同一条规则。

**三端对称**

- 注册清单（`entities/workbench-entities.ts`）、启动校验的调用点、内置编号三处，三端文件同名、内容相同。判定与停用原因在内核里只有一份，经 ADMIN-US-227 的三端同名绑定取用。说明条是各端原生组件，testid 相同。浏览器用例一份，跑三端。
- testid（登记进 ADMIN-US-227 的契约）：工作台布局里的常驻说明条 `workbench-schema-notice`，带 `data-direction`（`app-newer`、`app-older`）；旧标签页的刷新提示 `schema-reload-prompt`。停用原因沿用同步按钮上已登记的原因码 `schema-mismatch`。

### 没有覆盖的

清单门禁放行下面三种改动，但升级之前就有的本机副本会出问题。新设备从头建表、一切正常，所以发布前不容易发现。模板自己的实体没有这样的声明，写实体时怎么避开见[协作包说明的「数据模式清单」](../../../packages/collaboration/README.md#数据模式清单)。

- **后加的字段用在高级索引或生成列里**：`src/schema-lock.ts` 的 `constrainedFields()` 只看检查、按字段声明的唯一索引、组合外键与排他，不看非唯一的高级索引（声明了 `method`、`dialects` 或 `expression`）、按表达式建的唯一索引与生成列。补列（ADMIN-US-292）只加列，不建它们；平台打开旧副本时核对出缺了，抛 `AiaoRxConstraintDriftError`，副本打不开，没推送的修改也看不到。撤掉这条声明再发布一版，副本照常打开，修改都在；这期间新建的副本带着这条约束，撤掉之后轮到它们打不开（多出一条），要先把修改推送上去。
- **放宽已有的字段**（枚举加选项、不可空改成可空）：门禁只比取值类型。旧副本的表在建表时写下的 CHECK 与 NOT NULL 不会跟着改，新值在本机保存时被拒，拉取带新值的版本也失败、停在原来的版本，重新载入本机副本之后恢复。补出来的枚举列同样带着补列那时的 CHECK，之后再加选项也是如此。
- **给从一开始就有的字段加检查、高级索引、条件唯一索引（带 `where`）、区间排他**：清单里看不出，编号不提高门禁也通过；旧副本缺这条约束，与第一条一样打不开。普通的组合唯一索引不影响打开，但旧副本里没有它。

## 实现文件

- `rx-admin-template/apps/react/src/app/app-config.spec.ts`（Angular、Vue 同名）—— 启动校验的三端同名正负例
- `rx-admin-template/apps/react/src/app/entities/workbench-entities.ts`、`rx-admin-template/apps/angular/src/app/entities/workbench-entities.ts`、`rx-admin-template/apps/vue/src/app/entities/workbench-entities.ts` —— 删去 `COLLABORATION_ENTITIES`，工作台副本直接用注册清单；导出之前先调用启动校验
- `rx-admin-template/apps/react/src/app/entities/schema-manifest.spec.ts`（Angular、Vue 同名）—— 增加指纹表与「内容变了编号必须提高」的断言
- `rx-admin-template/apps/react/src/app/rx/setup_rx.ts`（Angular、Vue 同名）—— 注册清单经导出处取用，保证建库之前已校验
- `rx-admin-template/apps/react/src/app/rx/team-database.ts`（Angular、Vue 同名）—— 改用注册清单；按内核状态以只读方式打开
- `rx-admin-template/apps/react/src/app/entities/collaboration-labels.ts`（Angular、Vue 同名）—— 补项目与里程碑的协作界面标签
- `rx-admin-template/schema/collaboration-schema.json` —— 并入 planning，编号提高
- `rx-admin-template/schema/collaboration-schema.lock.json`（新增）—— 各编号的内容指纹与实体、字段清单，只追加
- `rx-admin-template/project.json` —— 清单生成命令的 Nx 目标
- `rx-admin-template/packages/collaboration/src/channel-entities.ts`（新增）—— 注册实体的校验：通道不支持的取值类型与加密字段、指向未注册实体的单值关联
- `rx-admin-template/packages/collaboration/src/space-features.ts`（由 ADMIN-US-242 新增）—— 声明校验的导出入口一并调用注册实体的校验
- `rx-admin-template/packages/collaboration/src/schema.ts` —— 清单拒绝加密字段；导出支持的取值类型
- `rx-admin-template/packages/collaboration/src/server/schemas.ts` —— 收回成员的 `schema` 命令；抽出供部署命令复用的登记步骤
- `rx-admin-template/packages/collaboration/src/server/bootstrap.ts` —— 演练与登记两种模式
- `rx-admin-template/packages/collaboration/src/server/repository.ts` —— 以部署身份登记的入口，写审计并广播
- `rx-admin-template/packages/collaboration/src/server/schema-flow.spec.ts` —— 部署登记、幂等与不满足约束的用例；成员发 `schema` 一律被拒
- `rx-admin-template/packages/collaboration/project.json` —— 演练与登记的 Nx 目标
- `rx-admin-template/packages/collaboration/src/client/team-database.ts` —— `teamDatabaseOptions()` 接收只读开关与迁移脚本
- `rx-admin-template/packages/collaboration/src/client/controller.ts` —— 工作台数据模式编号的读取、缓存与变化通知；`schemaDirection()`、`reopenSpace()`，应用较旧时首次载入停下
- `rx-admin-template/packages/collaboration/src/client/schema-gate.ts`（新增）—— 比对方向、常驻说明条、旧标签页的刷新提示与标签页之间的编号广播
- `rx-admin-template/packages/collaboration/src/client/sync-workbench.ts`、`mount.ts` —— 内置编号的登记与停用原因现场；按比对以只读打开与重开；说明条与刷新提示挂在工作台布局的提示区
- `rx-admin-template/packages/collaboration/src/client/team-tasks.ts` —— 导入之前按数据模式拦截；`unsupported_entity` 的提示改为刷新
- `rx-admin-template/deploy/scripts/deploy-local.mjs`、`rx-admin-template/deploy/scripts/pipeline.spec.mjs` —— 流水线加演练与登记两步
- `rx-admin-template/deploy/README.md` —— 数据模式升级步骤、收紧约束分两次发布、登记后的回滚说明
- `rx-admin-template/README.md` —— 「接入一组新业务」：注册即进工作台，接入协作不再是可选步骤；写明含不支持字段类型的实体本轮不能注册（标题不改名，ADMIN-US-101 的证据链接指向它）
- `rx-admin-template/packages/collaboration/README.md` —— 「数据模式清单」一节：生成、指纹、部署登记
- `rx-admin-template/packages/collaboration/e2e/shell/`（由 ADMIN-US-225 新增的目录）—— AC#1、AC#5～AC#8 的三端共用用例
- `rx-admin-template/apps/react-e2e/src/planning-domain.spec.ts` —— 本机工作台库（下线之前）里 planning 的既有用例，复验不改断言

## References

- [同步、空间与分支体验重做：方案与实施计划](../../plans/sync-workbench-redesign-tasks.md)
- [协作共享契约](../../collaboration-contract.md#下一版规则)：C07（元数据自动刷新、停用即说明原因）、C08（界面层不是安全边界）、[C12](../../collaboration-contract.md#c12统一工作台主干写入与压缩合并)（工作台内没有实体级读隔离）
- [决策记录](../../decisions.md)：D-09、D-13、D-18、[D-25](../../decisions.md#d-25废除空间统一进共享工作台取消直接推送以压缩合并进入主干)；[统一工作台改动清单](../../plans/unified-workbench-tasks.md)
- [后续需求](../../future-requirements.md)：更多字段类型进入提交通道
- [ADMIN-EPIC-007](../../epics/ADMIN-EPIC-007.md)
- 前置：[ADMIN-US-238 实体页](ADMIN-US-238-team-space-entity-pages.md)
- 前置：[ADMIN-US-218 差量提交与有界命令成本](ADMIN-US-218-delta-commits-bounded-cost.md)（AC#7：校验由清单驱动）
- 承接：[ADMIN-US-101 示例实体替换与元数据贯通](../domain/ADMIN-US-101-replace-sample-domain.md) AC#1
- 相关：[ADMIN-US-217 协作服务生产部署与运维闭环](ADMIN-US-217-production-deployment-operations.md)、[ADMIN-US-226 阶段 0 技术验证与平台缺口立项](ADMIN-US-226-tech-validation-platform-gap-stories.md)、[ADMIN-US-227 同步工作台内核、三端同名绑定与顶栏同步组](ADMIN-US-227-sync-workbench-kernel-bindings-header.md)、[ADMIN-US-239 首次载入、离线浏览与从本机数据导入](ADMIN-US-239-first-load-offline-import-local.md)、[ADMIN-US-242 按角色显隐](ADMIN-US-242-role-based-visibility.md)、[ADMIN-US-247 工作台的搜索、概览与命令面板](ADMIN-US-247-team-space-search-dashboard.md)、[ADMIN-US-248 工作台规模、配额与保留](ADMIN-US-248-space-scale-quota-retention.md)（部署身份的固定标识）、[ADMIN-US-250 本机一致性保护](ADMIN-US-250-local-consistency-multi-tab-undo-boundary.md)、[ADMIN-US-259 审计日志](ADMIN-US-259-space-audit-log.md)
- D-38 撤回：[ADMIN-US-260 工作树：为另一条分支开独立编辑位并集中管理](../../archive/collaboration/ADMIN-US-260-worktree-parallel-editing-management.md)
- 以本故事为前提：[ADMIN-US-267 本机工作台库下线](ADMIN-US-267-migrate-local-data-into-personal-space.md)
- 文档：[产品 README](../../../README.md)、[协作包运行说明](../../../packages/collaboration/README.md)、[部署手册](../../../deploy/README.md)
- 平台能力：[US-012 扩展字段语义与前端通信契约](../../../../requirements/stories/core/US-012-field-semantic-metadata.md)、[US-319 导入远端提交：保留提交身份并快进分支头](../../../../requirements/stories/collaboration/US-319-remote-commit-import.md)、[US-313 只读检出位](../../../../requirements/stories/collaboration/US-313-read-only-checkout.md)
- 相关平台能力：[US-314 可写检出位与从提交建分支](../../../../requirements/stories/collaboration/US-314-writable-worktrees.md)（挂上时按新结构重建）
