---
id: ADMIN-US-238
title: 工作台的实体页
status: Done
priority: High
epic: ADMIN-EPIC-007
created: 2026-11-29
updated: 2026-12-07
tags: [admin, workbench, entity, working-tree, collaboration]
dependsOn: [ADMIN-US-224, ADMIN-US-226, ADMIN-US-237]
capabilities: [rx:US-029, rx:US-039, rx:US-306, rx:US-546]
---

# 用户故事：工作台的实体页

## 作为/我想要/以便

**作为** 工作台的成员
**我想要** 像用本机数据一样，用完整的实体页浏览和编辑工作台里的团队数据
**以便** 不必在协作页里一块固定高度的区域编辑，也不必翻一张没有筛选和排序的只读大表

## 背景

- **平台前置补记（2026-12-06）**：[需求深度评审](../../plans/requirements-review-2026-12-06.md)指出，AC#3 的「只用键盘打开详情」被记为平台缺口，却没有进入依赖治理：根需求里没有对应故事，本故事的平台能力引用里也没有这一前置。现已立项为根 [US-546](../../../../requirements/stories/domain/US-546-entity-list-row-actions-keyboard.md)（EntityList 行内操作的键盘入口），登记进 [ADMIN-US-226](ADMIN-US-226-tech-validation-platform-gap-stories.md) 平台缺口表第 25 行，`capabilities` 加入 `rx:US-546`。产品已定不在产品侧做替代实现；AC 与状态不变，AC#3 保持 ⚠️，等 US-546 交付、三端用例补上键盘打开详情之后再转通过。
- **US-546 落地（2026-12-07）**：根 US-546 已交付，三端用例已补「只读成员与审核者只用键盘走一遍……（AC#3）」，AC#3 转 ✅。
- **D-28 改写（2026-12-03）**：[D-28](../../decisions.md#d-28线上同步与实体页减负) 撤下实体页上方的旧「工作台」面板（`mount.ts`、`chrome.ts` 在实体路由上渲染的页头、离线状态、上下文条、落后提示与分支操作条），以 `/entities/assets/Asset` 为代表验收：同步走顶栏同步组，「另存为新分支…」在分支菜单里；上下文条与落后说明不再写（D-35，只留在芯片的数字上），待处理事项在「我的修改」页，离线状态在「我的修改」页与其他分区的页头；实体页上方只在出现时才有邀请的落地卡片、首次保存的说明、「有未保存的输入」与历史恢复的说明，都没有时整块不占位。「从本机数据导入…」随之移除（AC#6 改为移除回归）。在线人数进顶栏是 ADMIN-US-265 的候选，在此之前在线成员在变更请求等分区的页头里。
- **D-25、D-26 改写（2026-12-01）**：[D-25](../../decisions.md#d-25废除空间统一进共享工作台取消直接推送以压缩合并进入主干) 废除空间，团队数据就是一个部署里唯一的共享工作台。本故事由「团队空间的实体页」改为「工作台的实体页」：实体页、只读说明、未保存拦截、按记录标识筛选与记录清单保留，地址随 [ADMIN-US-237](ADMIN-US-237-space-switcher-routes-restore.md) 改到站点根（`/entities/:namespace/:name`），本机数据的实体页移到 `/local/entities/…`；「从本机数据导入…」保留到本机库下线（[ADMIN-US-267](ADMIN-US-267-migrate-local-data-into-personal-space.md)）；实体列表的行上不做新增、修改、删除标记，未推送的记录在「我的修改」页查看（[D-26](../../decisions.md#d-26外壳减负顶栏只留全局入口分支进底部状态栏推送与拉取合成一个按钮修改独立成页)）；只读说明里「空间已归档」的写法随 ADMIN-US-271 不交付而删去。规则见 [C12](../../collaboration-contract.md#c12统一工作台主干写入与压缩合并)，处置见[改动清单](../../plans/unified-workbench-tasks.md)。AC 只改称呼，编号与状态不变；路由改到站点根之后，证据里的用例改用新地址复验。
- 交付阶段：阶段 1，顺序与出口见[计划](../../plans/sync-workbench-redesign-tasks.md#分阶段交付)；归属 [ADMIN-EPIC-007](../../epics/ADMIN-EPIC-007.md)。与 [ADMIN-US-249](ADMIN-US-249-working-branch-and-branch-chip.md)、[ADMIN-US-250](ADMIN-US-250-local-consistency-multi-tab-undo-boundary.md) 同批交付。
- 承接的旧验收：ADMIN-US-205 AC#1、AC#3、AC#6；ADMIN-US-221 AC#2。旧故事保持 Done 留档，本故事交付时在对应旧 AC 旁注明接替关系。
- 现状：团队数据的编辑区嵌在协作页的工作区里。三端的 `pages/team-editor.*` 用实体页签加 `EntityList`，高度固定 32rem（`team-editor.tsx`（已随 ADMIN-US-238 删除） 的 `EDITOR_HEIGHT`），由协作包经 `renderEditor` 回调渲染成独立的 React 根、Angular 动态组件或 Vue 应用（`pages/team-editor-renderer.*`）。只有打开了自己的任务才出现；它没有地址，不进外壳的页签栏与面包屑。
- 现状：主干是另一块只读表。`client/workspace-view.ts` 的 `sharedPanel()` 向服务端读全部记录（`admin_shared_records`）后整表渲染，没有筛选、排序与详情，离线不可用；只读成员与审核者只能看这张表。
- 本机数据的实体页（三端 `pages/entity-list-page.*`）用的是同一个 `EntityList`，库取自最近的 Provider。[ADMIN-US-237](ADMIN-US-237-space-switcher-routes-restore.md) 把工作台路由里的库换成工作台的本机库之后，同一个页面组件就能读写团队数据。
- 写权限已经在本机生效：工作台本机库的实体是业务实体的克隆，增删改要求 `edit`（`client/team-database.ts` 的 `teamDatabaseOptions()`，[ADMIN-US-224](ADMIN-US-224-team-database-standard-grants.md)），`EntityList` 随授权快照显隐入口。缺的是原因说明：平台只在「只读实例」与「还没取到授权」两种情形下显示提示条，没有 `edit` 时只是把入口藏起来。
- 规则依据：契约 C08 功能权限表里「实体页的写入口」一行（行只读并写明原因）、C07 状态表的「未保存输入」「修改（未推送）」与 C12「一个工作台」，见[下一版规则](../../collaboration-contract.md#下一版规则)；方向见 [D-14～D-24](../../decisions.md#d-14单一数据通道) 中的 D-16（D-17 由 D-25 取代）。

## 范围边界

### In Scope

- 工作台的每个实体一个地址 `/entities/:namespace/:name`（站点根，ADMIN-US-237 的路由清单）；页面与本机数据是同一套 `EntityList`：筛选、排序、滚动分批加载、列设置、详情与表单、关联选择
- 侧栏「数据」组列出工作台里的实体
- 数据来自工作台的本机库，显示的是当前分支；浏览不产生修改
- 保存进入当前分支，成为未推送的修改，计入 ↑N；不上传
- 没有编辑权或还没取到授权时：没有写入口、行只读，页面写明原因
- 未保存输入：页面标出、离开前拦下并定位到表单，并把状态与定位方法交给内核，供推送、拉取、切换分支与离开工作台使用
- 按记录标识筛选的入参，供拉取结果与「我的修改」页跳到记录
- 实体页上方不再有旧「工作台」面板（D-28）：页头、离线状态、上下文条、落后提示与分支操作条都撤下；「另存为新分支…」在分支菜单里；上下文条与落后说明不再写（D-35），只在出现时才有的说明（落地卡片、首次保存、未保存的输入、历史恢复）留在实体页上方，都没有时不占位
- 「从本机数据导入…」随 D-28 移除：实体页与空态没有导入入口，读取本机数据的回调与批量写入链路删去
- 工作区分区的内嵌编辑区与主干只读表下线，三端的 `team-editor` 文件与协作包的 `renderEditor` 约定删除

### Out of Scope

- 保存即有分支、分支芯片、上下文条的文案（[ADMIN-US-249](ADMIN-US-249-working-branch-and-branch-chip.md)）
- 拉取与切换期间的遮罩、多标签页跟随、撤销边界（[ADMIN-US-250](ADMIN-US-250-local-consistency-multi-tab-undo-boundary.md)）
- 首次载入的进度与续传；导入到当前分支、超限分批与新的预览（[ADMIN-US-239](ADMIN-US-239-first-load-offline-import-local.md)）
- 工作台为空时的引导空态（[ADMIN-US-240](ADMIN-US-240-first-use-guidance-empty-states.md)）
- 侧栏实体菜单上的未推送条数与「我的修改」页（[ADMIN-US-231](ADMIN-US-231-sync-center.md)）；实体列表的行上不做新增、修改、删除标记（D-26，平台缺少行装饰位）
- 工作台的搜索、概览与命令面板（[ADMIN-US-247](ADMIN-US-247-team-space-search-dashboard.md)）
- 查看同事分支的改动（[ADMIN-US-254](ADMIN-US-254-team-branches-transfer.md)）
- 让更多实体接入工作台（[ADMIN-US-246](ADMIN-US-246-entity-space-declaration-schema-rollout.md)，planning 夹具在那里登记为工作台实体）；今天接入工作台的只有资产样例的三个实体
- 单条记录的独立地址：不在本轮，用筛选入参代替
- 本机数据实体页（`/local/entities/…`，ADMIN-US-237）的行为：不变
- D-25 取消：工作台不提供归档，只读说明没有「空间已归档」的写法（[ADMIN-US-271](../../archive/collaboration/ADMIN-US-271-space-rename-archive-restore.md) 不交付）

### 前置的平台能力

- 三端 `EntityList` 及其入参 `fixedQuery`、`initialFilter` 与未保存状态输出（React `onDirtyChange`、Angular `dirtyChange`、Vue `dirty-change`）：已有。
- 按授权快照派生行与入口的能力（[US-029](../../../../requirements/stories/core/US-029-rbac-owner-role-permission.md)、[US-039](../../../../requirements/stories/core/US-039-instance-access-scope.md)）、工作树对写入的捕获（[US-306](../../../../requirements/stories/collaboration/US-306-working-tree-commits.md)）：已有。
- 缺口「EntityList 外部只读入参、撤销开关与行装饰位」：`EntityList` 的只读只看实例的静态属性与授权快照，没有运行时开关。平台交付前的做法见技术笔记「写入的前提」。
- 缺口「EntityList 行内操作的键盘入口」（[根 US-546](../../../../requirements/stories/domain/US-546-entity-list-row-actions-keyboard.md)）：列表是画布，行内的查看与删除图标只能用指针点，只读成员与审核者只用键盘打不开记录详情。AC#3 的「只用键盘打开详情」等它交付，产品不做替代实现。
- 路由里换绑后，详情对话框与关联选择器读写的也是工作台的本机库：[ADMIN-US-226](ADMIN-US-226-tech-validation-platform-gap-stories.md) 的 V1 已通过（计划的平台缺口「三端在路由子树里换绑 AiaoRX 实例」不立项，证据登记在根 [US-240](../../../../requirements/stories/framework/US-240-swap-rx-instance-on-identity-change.md)）。

## 验收标准

| #   | 前置条件                                                                                         | 操作                                                                                                                                     | 预期结果                                                                                                                                                                                                                                       | 状态 |
| --- | ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 已进入工作台，主干有分属多个实体的记录；编辑者与只读成员各一次                                   | 点侧栏「数据」组的每个实体；在其中一页筛选、排序、滚动到底、打开一条记录的详情后直接关闭；断网后重复一遍；再打开工作台里没有的实体的地址 | 每个实体各有地址，页面与本机数据的实体页是同一套列表、筛选、排序、列设置与详情；列出的记录与主干一致；断网后同样可用；全程 ↑N 不变，没有产生修改。工作台里没有的实体显示「未找到实体」的失败态，不显示本机数据里的同名实体                     | ✅   |
| 2   | 有编辑权，已在自己的一条分支上，在线                                                             | 在三个实体里各做一处并保存：新增一条记录、编辑一条、删除一条；然后刷新；另一账号进入工作台                                               | 每次保存立即生效，不要求确认，也不推送；↑N 为 3（按记录计）；刷新后三处修改都在；保存期间命令入口没有收到请求；另一账号的实体页里看不到这些修改，主干不变                                                                                      | ✅   |
| 3   | 只读成员与审核者的有效会话，都没有编辑权                                                         | 打开实体页并只用键盘走一遍；再用该会话绕过界面直接向命令入口发送上传                                                                     | 没有新增与删除入口，行只读，详情以查看方式打开；列表上方常驻一句说明，写明我的角色、不能修改的原因与需要修改时联系工作台的管理员，读屏可读出；上传被服务端拒绝，云端的分支与主干无变化                                                         | ✅   |
| 4   | 编辑表单里有未保存的输入                                                                         | 依次：刷新页面；点侧栏的另一个菜单；点浏览器后退                                                                                         | 刷新时浏览器提示有未保存的内容；应用内两次离开都被拦下，焦点回到该表单，并提示先保存或取消；页面上有「有未保存的输入」的标记；保存或取消后标记消失，可以离开                                                                                   | ✅   |
| 5   | 一个带记录标识筛选条件的实体页地址，其中一个标识不存在                                           | 打开该地址；再清除这个条件                                                                                                               | 只列出标识存在的记录，筛选区显示一个可清除的条件；清除后列出全部记录；不存在的标识不报错                                                                                                                                                       | ✅   |
| 6   | 在线，有编辑权，本机数据里有记录；另以只读成员登录一次                                           | 在实体页与实体空态里找「从本机数据导入…」                                                                                                | 「从本机数据导入…」已随 D-28 移除：两种角色的实体页、实体空态与预览里都没有导入入口与导入文案；工作台的实体页里没有本机数据的记录，本机数据照常 （由 ADMIN-US-239 AC#5、AC#6 接替）                                                            | ✅   |
| 7   | 已进入工作台，有编辑权，已在自己的一条分支上                                                     | 查找工作区的内嵌编辑区与主干只读表；查看侧栏、实体页上方与分支菜单                                                                       | 固定高度的内嵌编辑区、实体页签与主干只读表都不存在，侧栏没有「工作区」；实体页上方没有旧「工作台」面板（D-28：没有页头、上下文条与分支操作条），上下文条在分支菜单里；创建或查看变更请求、另存为新分支、放弃修改由「我的修改」页与分支菜单承接 | ✅   |
| 8   | 没有编辑权的授权快照（只读成员）；协作包对真实 AiaoRX 的单测                                     | 绕过界面，经工作台本机库的公开写入口新增一条记录                                                                                         | 写入以 `PermissionDeniedError` 被拒，没有进入工作树，记录数与 ↑N 不变，没有发出云端请求                                                                                                                                                        | ✅   |
| 9   | 有编辑权的成员首次在此设备进入工作台，授权读取失败（用例拦截授权请求使其返回 503，其余读取正常） | 打开实体页；再放开拦截并触发重连                                                                                                         | 可以浏览，没有新增、编辑与删除入口；列表上方是「还没取到授权」的提示，不显示写明角色的只读说明；放开拦截后不刷新即出现写入口，提示消失                                                                                                         | ✅   |
| 10  | 调用方要跳转的记录标识清单超过放进地址的阈值                                                     | 按清单跳到实体页，点「显示全部」；再按清单跳一次并刷新                                                                                   | 只列出清单里的记录，列表上方写明正在只看这些记录并给出「显示全部」，点它后列出全部记录；刷新后回到全部记录，并提示这份记录清单已失效                                                                                                           | ✅   |
| 11  | 三端                                                                                             | 以 Angular、React、Vue 三个应用为目标运行同一份实体页用例，界面语言中文与英文各一遍                                                      | 结果一致；只读说明、未保存输入的标记与实体页上方的说明的位置、文案与 testid 相同                                                                                                                                                               | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据（AC 全部 ✅，硬依赖都已 Done，故事 Done）：

- 复验入口：`pnpm nx run rx-admin-template-fullstack-e2e:e2e -- space-entities local-import-removed`（不带 `--project`：三端各跑一遍并比对结果，ADMIN-US-225 AC#7；中文项目跑全部用例，英文项目跑带 bilingual 标签的用例）；协作包单测 `pnpm nx run admin-collaboration:test -- src/client/team-database.spec.ts src/client/mount.spec.ts src/client/entity-notes.spec.ts src/client/record-filter.spec.ts`；三端应用组件用例 `pnpm nx test rx-admin-template-<react|angular|vue> -- entity-list-page space-page`。
- 以下浏览器用例都在 `packages/collaboration/e2e/shell/space-entities.spec.ts`，路径已是站点根的 `/entities/…`；三端与英文项目整份文件复验通过。
- AC#1 ✅：「每个实体各有地址……（AC#1）」（侧栏逐个进入每个实体、断网后冷启动同一实体页、↑N 不出现、库里没有的实体显示 `entity-load-failed`）；「主干有分属多个实体的记录：只读成员筛选、按列排序、滚到底、以查看方式打开详情后直接关闭，断网后重复……」与「编辑者逐个实体浏览：筛选、排序、滚到底、打开详情后直接关闭，断网后重复……（AC#1）」（两种角色各一次，列出的与主干一致、↑N 不出现、编辑者的主干记录前后不变）。「不显示本机数据里的同名实体」目前没有可区分的场景：注册即进工作台，本机数据与工作台的实体清单相同（ADMIN-US-246），没有只在本机的实体；出现这样的实体时再补用例。
- AC#2 ✅：「在自己的分支上保存……（AC#2）」（立即生效、命令入口没有请求、↑N 按记录计、刷新后都在、另一账号看不到、主干不变）与「三个实体里各做一处并保存……（AC#2）」（资产分类新增、项目编辑、资产删除，↑N 按记录计，刷新后三处都在，另一账号三个实体里都还是主干的样子，主干记录不变，命令入口没有请求）。
- AC#3 ✅：`e2e/shell/space-entities.spec.ts` 的「只读成员与审核者……（AC#3）」（没有新增与删除入口、常驻写明角色的只读说明 `role="status"`、服务端拒绝上传）与「只读成员与审核者只用键盘走一遍……（AC#3）」：Tab 依次经过的控件里没有新增与删除，Tab 走到列表的行（根 US-546 的行级键盘入口 `entity-row`），方向键移到目标那一行，回车以查看方式打开详情（字段只读、没有保存），Esc 关闭后焦点回到那一行；两种角色在 react、angular、vue 与三个 `-en` 项目上通过。
- AC#4 ✅：「编辑表单有未保存的输入……（AC#4）」（浏览器离开提示、点侧栏与后退被拦下并提示、焦点回到表单、标记、取消后可离开）与「未保存的输入：后退被拦下并提示……保存之后标记消失，可以离开……（AC#4）」（保存之后标记消失，可以进入另一个菜单，再后退不再被拦）；离开守卫按「报告未保存输入时的实体页路径」放行（`src/client/space-leave.ts` 的 `spaceUnsavedPath()`，单测 `src/client/mount.spec.ts`）。
- AC#5 ✅：「带记录标识筛选条件的地址……（AC#5）」（只列出存在的记录、筛选区有可清除的条件 `clear-filter`、清除后列出全部、不存在的标识不报错）；地址的 `filter` 参数交给 `initialFilter`（三端 `pages/entity-list-page.*`，组件用例 `pages/entity-list-page.spec.*`）。
- AC#6 ✅（D-28 移除回归）：`e2e/shell/local-import-removed.spec.ts`「「从本机数据导入」已移除（D-28）……」（编辑者与只读成员的实体页、实体空态与预览都没有导入入口，工作台里没有本机数据的记录，本机数据照常）三端与英文项目复验通过；三端 `pages/space-page.spec.*`「D-28：不再把本机数据的读取交给协作界面」。原「从本机数据导入……（AC#6）」用例与 `workspace-view.ts`、`import-anonymous.ts` 及其单测已随 D-28 删除。
- AC#7 ✅：「内嵌编辑区与主干只读表都不在了；实体页上方没有旧「工作台」面板……（AC#7）」（没有页头、上下文条与分支操作条，上下文条与主动作 `branch-main-action` 在分支菜单里，实体页里没有页签栏，侧栏没有「工作区」，另存为新分支不在实体页上方，「我的修改」页有 `my-changes-discard` 与 `my-changes-main-action`）；实体路由不渲染旧面板 `src/client/mount.spec.ts`，只在出现时才有的说明 `src/client/entity-notes.spec.ts`。`team-editor`、`renderEditor`、`sharedPanel()`、`task-view.ts`、`workspace-view.ts` 已删除。「放弃修改」由 [ADMIN-US-231](ADMIN-US-231-sync-center.md) AC#8 接替；「创建或查看变更请求」由 [ADMIN-US-262](ADMIN-US-262-one-step-submit-request-merge.md) AC#1、AC#7 接替；「另存为新分支」由 [ADMIN-US-232](ADMIN-US-232-needs-attention-divergence-uncertain-session.md) AC#2 接替（分叉时的另存只在「我的修改」页需要处理里的分叉条目上，实体页上方只在分支已合并、还留着未推送修改时给出它，ADMIN-US-249 AC#17）。
- AC#8 ✅：`src/client/team-database.spec.ts` 的「AC#5 没有 edit 的成员绕过界面写……」（ADMIN-US-224 的同一条单测，真实 AiaoRX，复验命令里的协作包单测）。
- AC#9 ✅：「有编辑权的成员首次在此设备进入空间、授权读取失败……（AC#9）」（浏览器网络层让授权函数答 503；可以浏览、没有写入口、提示「还没取到授权」、不显示角色说明，放开后不刷新即出现写入口）；工作台本机库打开时授权函数答不上来不挡打开、下一次刷新再连（`src/client/team-database.spec.ts` 的「授权读取失败（服务端回 503）……」）。
- AC#10 ✅：三端组件用例 `apps/<react|angular|vue>/src/app/pages/entity-list-page.spec.*`（经内核暂存清单、「显示全部」、刷新后失效）；分界判定与暂存 `src/client/record-filter.spec.ts`。
- AC#11 ✅：上述浏览器用例整份文件三端各跑一遍、中英文各一遍，三端比对（用例文件、标题与结果一致）通过；「实体页上方的说明三端位置、文案、testid 相同……（AC#11）」逐项核对只读说明 `space-entity-readonly`、历史恢复的说明与「有未保存的输入」的说明：都排在列表之上，文案按界面语言取同一词条，未保存的标记同时挂在说明行与实体页根元素上。按记录清单只看部分记录的说明 `space-entity-record-list` 的三端一致由 AC#10 的组件用例承担。
- 已知限制：Angular 的详情对话框是按需加载的代码块，离线外壳只缓存在线时取到过的资源，在线时从没打开过新增或详情对话框的设备，离线时打不开它（ADMIN-US-237 AC#10 的用例先在线打开一次）。

## 技术笔记

本节路径省略前缀 `rx-admin-template/`；`client/` 指 `packages/collaboration/src/client/`。

**页面复用**

- 三端 `pages/entity-list-page.*` 只依赖注入的库与路由参数（`findWorkbenchEntity(rx.config.entities, namespace, name)`）。工作台路由里注入的是工作台的本机库（ADMIN-US-237 的工作台布局），同一个组件直接可用，不再经 `renderEditor` 回调另起一棵组件树。工作台本机库没有注册的实体走现有的失败态（`entity-load-failed`），不会落到本机数据的库。工作台布局以库实例为键重建页面出口（ADMIN-US-237），ADMIN-US-249 在键里加上当前平台分支，所以重新打开库、换分支后实体页整页重挂，不持有旧库或旧分支的查询。
- 地址前缀要参数化：`pages/entity-shell.*` 的重定向与侧栏菜单今天写死 `/entities/…`。抽出「实体页基地址」，工作台为 `/entities`，本机数据为 `/local/entities`（ADMIN-US-237 把本机数据移到 `/local/…`）。
- 列表按实体重建：三端 `EntityList` 在实体变化时已经复位筛选、排序与列设置（React 在渲染期重置，Angular 用 `linkedSignal`），本机页换实体时不会带过去上一个实体的条件，这一点三端一致。差别只在组件是否复用：Vue 的本机页与三端 `team-editor` 以实体为键重建（React、Vue 用 `key`，Angular 用按实体名 `track` 的 `@for`），React 与 Angular 的本机页复用同一个列表实例。工作台实体页三端统一以实体为键重建，不依赖组件内部的复位；本机页不改。
- 实体清单来自工作台本机库注册的实体，即三端 `entities/workbench-entities.ts` 的 `COLLABORATION_ENTITIES` 的克隆，今天是资产样例的三个；planning 夹具由 [ADMIN-US-246](ADMIN-US-246-entity-space-declaration-schema-rollout.md) 登记为工作台实体。菜单用三端 `entities/entity-registry.ts` 现有的 `visibleEntityEntries()` 生成。
- 侧栏在工作台布局的 Provider 之外渲染，现有的记录数徽标（React `EntityCountBadge`、Angular `app-entity-count`、Vue `entity-count.vue`）用 `useAiaoRx()` 取库，在工作台里会数到本机数据的库。工作台菜单不带记录数徽标；未推送条数由 ADMIN-US-231 从内核取数后接到同一个菜单扩展位。

**写入的前提**

- 保存经 AiaoRX 的写入口，由 working-tree 捕获成当前分支工作树的条目，↑N 由 ADMIN-US-227 的内核经 `TeamDatabase.onWrite` 重算。本故事不新增服务端命令。
- 写入只能落在一条工作分支上，主干镜像不承载本机修改（D-16）。ADMIN-US-249 交付后，进入工作台即停在工作分支上，这一条自然成立。两条故事同批合入；若本故事先合入，没有打开自己分支的成员停在主干镜像上，此时实体页的写入口必须整体停用并提示先新建分支。`EntityList` 没有外部只读入参，停用用页面级遮罩加 `inert`，做法与 ADMIN-US-250 的遮罩相同，不自造列表。
- [ADMIN-US-224](ADMIN-US-224-team-database-standard-grants.md) 的 AC#1～AC#5 是保留项：用例把「打开任务」换成「打开工作台的实体页」，断言不变，标识 `entity-write-blocked` 保留。

**没有编辑权时的说明**

- 平台 `EntityList` 的提示条只覆盖两种原因（`rx-model` 的 `EntityWriteBlockedReason`：`read-only-instance`、`grants-unknown`）。成员没有 `edit` 属于 `missing-permission`：入口隐藏、行只读，没有文字。
- 工作台实体页在列表上方加一条说明，读 ADMIN-US-227 的 `useSpaceAccess()`：授权已知且没有 `edit` 时显示，写明我的角色、可以浏览、不能新增编辑删除、需要修改时找管理员。`role="status"`，标识 `space-entity-readonly`。页面壳各端原生；词条放各端的 `i18n/page-messages.ts`，三端键名与文案相同，角色名取 ADMIN-US-227 的角色常量。
- 根 US-542 交付之后，这条说明改由平台 `EntityList` 的外部只读显示：三端实体页把 `readOnly` 与写明角色的 `readOnlyReason` 交给列表，列表顶部的 `entity-write-blocked`（`role="status"`）显示同一句文案、关掉写入口；页面不再自己渲染 `space-entity-readonly`，功能登记表与浏览器用例改认 `entity-write-blocked`。拉取期间的遮罩与 `resetSessionState()` 不动（它们还管 moved 与待拉计数），团队空间的撤销照常可用（owner 定）。
- 这条说明之后的变化：[ADMIN-US-242](ADMIN-US-242-role-based-visibility.md) 交付后，改读按功能判定的键（功能权限表的「写数据」行），不再直接读 `edit`。工作台不提供归档（D-25），快照缺 `edit` 只会是角色造成的，没有「空间已归档」的写法。
- 本机拒绝是快速失败，不是安全边界（C08）：公开写入口对没有 `edit` 的快照抛 `PermissionDeniedError`，不进工作树。页面里没有交出库实例的测试口子，这一条由 AC#8 在协作包对真实 AiaoRX 的单测里验收（`client/team-database.spec.ts`）；AC#3 的浏览器用例验证没有入口，并用 ADMIN-US-225 的助手直接调用命令入口验证服务端拒绝。
- 授权还没取到时（AC#9）：快照状态未知，平台 `EntityList` 收起写入口并显示「还没取到授权」的提示条（`grants-unknown`）；工作台实体页的只读说明只在授权已知且没有 `edit` 时出现，两者不同时出现。ADMIN-US-242 交付后，其余工作台页面由路由的门显示同一句。

**未保存输入**

- 本机数据的实体页今天没有接 `EntityList` 的未保存状态；`team-editor` 接了，经 `reportDirty` 交给协作包的 `UnsavedInput`（`client/unsaved-input.ts`，有未保存输入时挂 `beforeunload`）与 `controller.unsavedInput`。工作台实体页接到 ADMIN-US-227 内核持有的同一个状态。
- 定位：`EntityList` 只报布尔值，不交出表单句柄。实体页向内核登记一个定位函数，把焦点移回页面里打开着的对话框。[ADMIN-US-229](ADMIN-US-229-explicit-push.md)（推送）、[ADMIN-US-230](ADMIN-US-230-explicit-pull-visible.md)（拉取）、ADMIN-US-249（切换分支）、ADMIN-US-237（离开工作台）被拦下时都调用它。
- 应用内离开：React 用 `useBlocker`（应用已是数据路由器），Angular 用 `canDeactivate`，Vue 用 `onBeforeRouteLeave`。标记沿用现有属性 `data-unsaved-input`，挂在实体页的根元素上。
- Angular 的表单在失焦或回车时才提交取值，没失焦就离开不会被判为未保存（平台文档已写明，ADMIN-US-221 的证据里登记过）。用例先让输入失焦。

**筛选入参**

- 地址查询参数 `filter` 原样交给 `EntityList` 的 `initialFilter`（JSON 字符串），用户可以清除，地址可以分享。AC#5 验证这一种。
- 记录太多、放不进地址时，调用方把记录标识清单暂存在内核里，地址只带一个键；实体页读出后拼成 `fixedQuery`。`fixedQuery` 与用户筛选做 AND 合并，不在筛选区显示、用户清不掉，所以实体页在列表上方自己写明正在只看这些记录，并给出「显示全部」（去掉地址里的键）。刷新后清单失效，页面回到全部记录并提示。AC#10 验证这一种，在三端组件用例里由用例经内核登记清单后渲染实体页。
- 两种的分界由协作包导出的同一个函数判定：编码后的 `filter` 参数不超过 2000 个字符时用地址参数，超过时暂存（刷新时整条地址会发给静态服务器，过长会被拒）。调用方不自己选：ADMIN-US-230 的「查看本次更新」按它在两种之间选，「我的修改」页（ADMIN-US-231）的「跳到记录」只有一条记录，总是地址参数。

**上下文区与旧入口**

- 工作台布局在页面出口上方留一个上下文区。本故事交付时，把工作区分区里的任务面板（`client/workspace-view.ts` 的 `tasksPanel()`）与任务状态条（`client/task-view.ts`）挂进去，保证这些入口在阶段 1 不丢：新建与打开分支（ADMIN-US-249 接替）、创建或查看变更请求（[ADMIN-US-262](ADMIN-US-262-one-step-submit-request-merge.md) 之前保留）、另存为新分支（[ADMIN-US-232](ADMIN-US-232-needs-attention-divergence-uncertain-session.md) 接替）、放弃修改（由「我的修改」页的放弃修改接替，ADMIN-US-231，标识 `my-changes-discard`）。状态条上的「同步」「拉取远端版本」、版本信息行与「本机提交历史」列表由 ADMIN-US-229 删除。「本机提交历史」（`client/task-view.ts` 的 `localHistory()`，折叠项，带 `data-commit-id`、`data-author-id`，跨设备续作用例靠它核对版本标识、父链与作者）在本故事里原样随状态条进上下文区、不移除；ADMIN-US-229 下线它时，用例改读 229 的 `sync-result` 上的 `data-branch-head` 与 ADMIN-US-230 的 `pull-version`，ADMIN-US-228 的迁移清单按此登记。上下文区之后由 ADMIN-US-249 的上下文条使用。
- AC#6 与 AC#7 断言的是阶段 1 的承接入口，之后由别的故事接替：AC#6 的导入由 ADMIN-US-239 接替（写进当前分支，超限按批写入）；AC#7 的三个入口分别由 ADMIN-US-262（创建或查看变更请求）、ADMIN-US-232（另存为新分支）、「我的修改」页（ADMIN-US-231，放弃修改的标识 `my-changes-discard`）接替。接替的故事交付时，按根约定在这两条 AC 旁写明接替的故事与它的 AC，不改写原 AC。条件主动作（送审、请求合并、合并到主干）之后在「我的修改」页与分支菜单里（D-26，ADMIN-US-262），不留在上下文区。旧的 `workspace` 段已下线，不做重定向。
- 「从本机数据导入…」从任务面板移到上下文区，沿用现有的 `importPreview()`、`readAnonymousRecords()` 与 `controller.importRecords()`，用词由 [ADMIN-US-228](ADMIN-US-228-terminology-switch-e2e-migration.md) 换成「本机数据」。行为也沿用：预览在线读主干记录来比对，确认后经 `createTask()` 新建一条分支（ADMIN-US-249 合入后它只在本机建、不先登记）、切过去再写入，所以 AC#6 断言的是新分支。超过 `importLimit`（10000 条）仍不能确认。导入到当前分支、离线可用、分批与新的预览归 ADMIN-US-239。这样 ADMIN-US-204 AC#2 在阶段 1 出口仍有可运行的用例。ADMIN-US-267 下线本机库时，这个入口连同导入一并删去（D-25 第 6 项）。

**下线清单**

- 协作包：`client/team-editor.ts`（`RenderTeamEditor`、`TeamEditorContext`）与 `CollaborationOptions.renderEditor`；`client/mount.ts` 里的编辑区宿主与 `syncEditor()`；`sharedPanel()`。`controller.loadSharedRecords()` 仍被导入预览的冲突比对使用，`controller.sharedRecords()` 仍被变更请求页使用（`client/pr-view.ts`），`client/records-view.ts` 的只读表仍被导入预览、变更请求与历史使用，三者保留。
- 三端：`pages/team-editor.*`、`pages/team-editor-renderer.*`、`pages/team-editor.spec.*`，词条 `teamEditor.entities`，标识 `team-editor`。
- 协作包「不含具体实体名」的门禁（`src/domain-free.spec.ts`）继续成立。

**三端对称**

- 实体页与页面壳各端原生，沿用各端现有的实体页文件；页面词条在各端 `i18n/page-messages.ts`，键名与文案三端相同；未保存输入的登记接口、定位约定与导入对话框来自协作包同一份。浏览器用例一份，放在 ADMIN-US-225 的三端外壳用例目录。新增的 `space-entity-readonly`、按记录清单只看部分记录时的说明 `space-entity-record-list`（其中的「显示全部」为 `space-entity-show-all`）与挪到实体页根元素的 `data-unsaved-input` 登记进 ADMIN-US-227 的 testid 契约，下线的 `team-editor` 登记进 ADMIN-US-228 的迁移清单。

**用例迁移**

- `packages/collaboration/e2e/collaboration.spec.ts` 里经内嵌编辑区录入的步骤改走实体页，集中在录入助手里改；「匿名资产只在预览确认后复制到任务，原库与共享分支均保持原样」与 `e2e/date-import.spec.ts` 改从实体页进入导入，登记进 ADMIN-US-228 的迁移清单。
- 已部署目标的 `e2e/deployed-smoke.spec.ts` 承载 [ADMIN-US-217](ADMIN-US-217-production-deployment-operations.md) AC#8 的回滚冒烟：今天打开 `/collaboration`、点团队，再靠「共享数据 · 团队名」标题找到 `sharedPanel()` 里的记录。只读表下线后改为登录后进入工作台，在实体页断言回滚前后合并的记录都在，断言不变；同批登记进 ADMIN-US-228 的迁移清单，交付时按 ADMIN-US-217 的复验命令跑一次。

**需在 ADMIN-US-226 验证**

- V1（已通过）：详情对话框、关联选择器与保存读写的都是路由里注入的库（工作台的本机库）。
- V3、V4：实体页常驻时，拉取与切换分支窗口内的保存不会落到主干镜像；结论决定「写入的前提」里的遮罩是否足够。

## 实现文件

- `rx-admin-template/apps/react/src/app/pages/entity-list-page.tsx`、`rx-admin-template/apps/angular/src/app/pages/entity-list-page.ts`、`rx-admin-template/apps/vue/src/app/pages/entity-list-page.vue` —— 在工作台路由里复用：接未保存输入与定位函数、筛选入参、只读说明、按实体重建列表。
- `rx-admin-template/apps/react/src/app/pages/entity-shell.tsx`、`rx-admin-template/apps/angular/src/app/pages/entity-shell.ts`、`rx-admin-template/apps/vue/src/app/pages/entity-shell.vue` —— 实体页基地址参数化（工作台 `/entities`，本机数据 `/local/entities`）。
- `rx-admin-template/apps/react/src/app/router.tsx`、`rx-admin-template/apps/angular/src/app/app.routes.ts`、`rx-admin-template/apps/vue/src/app/router.ts` —— 站点根下的实体页路由与离开守卫（随 ADMIN-US-237 的路由清单）；工作区段下线。
- `rx-admin-template/apps/react/src/app/shell/workbench-menu.tsx`、`rx-admin-template/apps/angular/src/app/shell/workbench-menu.ts`、`rx-admin-template/apps/vue/src/app/shell/workbench-menu.ts` —— 工作台菜单的「数据」组。
- `rx-admin-template/apps/react/src/app/pages/team-editor.tsx`、`rx-admin-template/apps/react/src/app/pages/team-editor-renderer.tsx` 及 Angular、Vue 的同名文件与单测 —— 删除。
- `rx-admin-template/apps/react/src/app/i18n/page-messages.ts` 及 Angular、Vue 的同名文件 —— 删除 `teamEditor.entities`，新增只读说明的词条。
- `rx-admin-template/packages/collaboration/src/client/team-editor.ts` —— 删除。
- `rx-admin-template/packages/collaboration/src/client/mount.ts` —— 删除编辑区宿主、`syncEditor()` 与 `renderEditor` 选项；任务面板与任务状态条改挂上下文区。
- `rx-admin-template/packages/collaboration/src/client/workspace-view.ts` —— 删除 `sharedPanel()`；导入入口移出任务面板。
- `rx-admin-template/packages/collaboration/src/client/unsaved-input.ts` —— 由实体页登记；增加定位函数。
- `rx-admin-template/packages/collaboration/src/client/record-filter.ts`（新增）—— 记录标识清单的两种跳转：放进地址或暂存在内核，以及两者的分界判定，带单测。
- `rx-admin-template/packages/collaboration/src/index.ts` —— 去掉 `RenderTeamEditor`、`TeamEditorContext` 的导出；导出记录跳转的函数。
- `rx-admin-template/packages/collaboration/src/messages.ts` —— 未保存输入的拦截提示、上下文区与导入入口换位后的中英文词条。
- `rx-admin-template/packages/collaboration/e2e/collaboration.spec.ts`、`rx-admin-template/packages/collaboration/e2e/date-import.spec.ts` —— 录入与导入的步骤改走实体页。
- `rx-admin-template/packages/collaboration/e2e/deployed-smoke.spec.ts` —— 回滚冒烟改为在工作台的实体页断言记录，不再定位共享数据面板。

## References

- [统一工作台与外壳减负：改动清单](../../plans/unified-workbench-tasks.md)：信息架构
- [同步、空间与分支体验重做：方案与实施计划](../../plans/sync-workbench-redesign-tasks.md)：平台缺口与替代做法
- [协作共享契约](../../collaboration-contract.md)：C07（状态）、C08（功能权限表、界面层不是安全边界）、C12（一个工作台）
- [Admin 产品决策](../../decisions.md)：D-16、D-18、D-25、D-26
- [ADMIN-EPIC-007](../../epics/ADMIN-EPIC-007.md)
- 前置：[ADMIN-US-237 进入共享工作台、路由与上下文恢复](ADMIN-US-237-space-switcher-routes-restore.md)
- 前置：[ADMIN-US-224 团队库接入标准 Supabase 适配器：身份核对、成员授权快照与按权限显隐](ADMIN-US-224-team-database-standard-grants.md)
- 前置：[ADMIN-US-226 阶段 0 技术验证与平台缺口立项](ADMIN-US-226-tech-validation-platform-gap-stories.md)（V1、V3、V4）
- 承接其旧验收：[ADMIN-US-205 任务草稿与连续编辑](ADMIN-US-205-task-draft-continuous-editing.md)（AC#1、AC#3、AC#6）、[ADMIN-US-221 团队任务草稿落在 AiaoRX 工作树](ADMIN-US-221-task-drafts-on-working-tree.md)（AC#2）
- 同批：[ADMIN-US-249 工作分支：保存即有分支与顶栏分支芯片](ADMIN-US-249-working-branch-and-branch-chip.md)、[ADMIN-US-250 本机一致性保护](ADMIN-US-250-local-consistency-multi-tab-undo-boundary.md)、[ADMIN-US-229 顶栏显式推送](ADMIN-US-229-explicit-push.md)、[ADMIN-US-230 顶栏显式拉取](ADMIN-US-230-explicit-pull-visible.md)
- 边界相邻：[ADMIN-US-227 同步工作台内核、三端同名绑定与顶栏同步组](ADMIN-US-227-sync-workbench-kernel-bindings-header.md)（`useSpaceAccess`、↑N）、[ADMIN-US-228 术语一次切换与协作用例迁移](ADMIN-US-228-terminology-switch-e2e-migration.md)、[ADMIN-US-231 「我的修改」页](ADMIN-US-231-sync-center.md)、[ADMIN-US-239 首次载入、离线浏览与从本机数据导入](ADMIN-US-239-first-load-offline-import-local.md)、[ADMIN-US-240 首次使用引导与空态](ADMIN-US-240-first-use-guidance-empty-states.md)、[ADMIN-US-254 团队分支与移交](ADMIN-US-254-team-branches-transfer.md)、[ADMIN-US-267 本机工作台库下线](ADMIN-US-267-migrate-local-data-into-personal-space.md)（导入入口的去留）
- 后续改读只读说明的判定：[ADMIN-US-242 按角色显隐：菜单、路由、顶栏与页面入口同一口径](ADMIN-US-242-role-based-visibility.md)（「写数据」行）
- 相关旧故事：[ADMIN-US-204 本地数据上下文隔离与显式导入](ADMIN-US-204-local-context-explicit-import.md)（AC#2 阶段 1 只换入口）、[ADMIN-US-217 协作服务生产部署与运维闭环](ADMIN-US-217-production-deployment-operations.md)（AC#8 的回滚冒烟）
- 平台缺口相关：[根 US-240](../../../../requirements/stories/framework/US-240-swap-rx-instance-on-identity-change.md)（V1 不通过时的出路之一）
- 平台缺口相关：[根 US-546 EntityList 行内操作的键盘入口](../../../../requirements/stories/domain/US-546-entity-list-row-actions-keyboard.md)（AC#3 的前置）
- 平台能力：[US-029 按作用域的成员写权限：实体声明作用域与所需权限，本地写入口快速拒绝，三端按行显隐入口](../../../../requirements/stories/core/US-029-rbac-owner-role-permission.md)
- 平台能力：[US-039 整库一个作用域：库里每一行都属于同一个团队时，实体不带作用域列也能按授权快照判定写入、三端按权限显隐](../../../../requirements/stories/core/US-039-instance-access-scope.md)
- 平台能力：[US-306 工作树与提交操作](../../../../requirements/stories/collaboration/US-306-working-tree-commits.md)
