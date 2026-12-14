---
id: ADMIN-US-240
title: 首次使用引导与空态
status: Done
priority: Medium
epic: ADMIN-EPIC-007
created: 2026-11-29
updated: 2026-12-04
tags: [admin, workbench, onboarding, collaboration]
dependsOn: [ADMIN-US-229, ADMIN-US-230, ADMIN-US-237, ADMIN-US-238, ADMIN-US-239, ADMIN-US-249]
capabilities: []
---

# 用户故事：首次使用引导与空态

## 作为/我想要/以便

**作为** 第一次使用工作台的人：还不是成员的账号，或刚加入的成员
**我想要** 在还不是成员、工作台里还没有数据、第一次保存、第一次推送和第一次拉取时，各得到一句解释
**以便** 不看文档也知道怎么加入、修改在哪、谁能看到、下一步做什么

## 背景

- **D-28 改写（2026-12-03）**：[D-28](../../decisions.md#d-28线上同步与实体页减负) 移除「从本机数据导入…」，AC#2 的编辑者空态不再给导入入口，只写明可以用「+ 新增」录入；实体页上方的旧「工作台」面板同时撤下，首次保存的说明（AC#3）仍在实体页上方，只在出现时占位。
- **实现记录（2026-12-03）**：按技术笔记落地。AC#1 的「团队共享的工作台」在界面上写作「成员共享的工作台」：「团队」是 ADMIN-US-228 停用词表里「工作台」的旧称，词条门禁不放行，意思不变。实体页空态的「从本机数据导入…」与上下文区的入口同一个出现条件、同一个打开函数：协作界面经 `client/local-import-entry.ts` 给出或撤下打开函数，三端空态订阅它；判定集中在 `client/space-empty-state.ts`。首次保存的说明放在上下文区上方一个常驻的 `role="status"` 区域（`hint-slot`），上下文区重绘时元素不变，读屏只读一次、焦点不丢。内核新增状态键 `hint`、命令 `dismissHint`，首次推送与首次拉取的说明随 `lastResult.hint` 给出（ADMIN-US-227 键清单已登记）。
- **D-25、D-26 改写（2026-12-01）**：[D-25](../../decisions.md#d-25废除空间统一进共享工作台取消直接推送以压缩合并进入主干) 废除空间，一个部署只有一个共享工作台，不再有「没有任何团队空间」的情形。「没有空间」的引导页改为「还不是成员」页：不是成员的账号登录后只看到这一页，写明需要由工作台的管理员邀请、可以从邀请链接加入，不显示任何工作台数据（[C12](../../collaboration-contract.md#c12统一工作台主干写入与压缩合并)「一个工作台」），落点是 [ADMIN-US-237](ADMIN-US-237-space-switcher-routes-restore.md) 的 `not-member` 说明页；「创建团队空间…」与自助创建的上限随 ADMIN-US-244 不交付而删去，dependsOn 去掉 ADMIN-US-244；空间切换器里「还没有团队空间」一行与标识 `switcher-no-spaces` 取消；「空的空间」改为工作台为空时的引导；直接推送取消，首次推送说明的后半句按主干保护三档写，主干位置上的两条说明删去；分支芯片随 [D-26](../../decisions.md#d-26外壳减负顶栏只留全局入口分支进底部状态栏推送与拉取合成一个按钮修改独立成页) 移到底部状态栏之后，说明里不写它在顶栏。处置见[改动清单](../../plans/unified-workbench-tasks.md)。AC#1 原位改写，其余 AC 只改称呼。
- 交付阶段：阶段 3，顺序与出口见[计划](../../plans/sync-workbench-redesign-tasks.md#分阶段交付)；归属 [ADMIN-EPIC-007](../../epics/ADMIN-EPIC-007.md)。不承接旧验收。
- 现状：没有任何引导。不是成员的账号只看到一句「暂无可访问团队，请接受邀请。登录不会自动成为管理员。」和一张粘贴邀请链接的卡片（`client/team-picker.ts`），不知道这里是什么、该找谁邀请。实体列表为空时，平台 `EntityList` 在表格里显示「暂无数据」，能新增时再加一句「点击「+ 新增」开始录入第一条…」；没有「从本机数据导入…」，也不说明录入的数据去哪、谁能看到。每次操作的结果是一条可关闭的提示，只说成没成功。
- 新模型让用户同时面对工作台、分支、修改、推送、拉取几个新概念。阶段 1～2 的界面只在出错时解释（需要处理条目、停用原因）；一切正常的第一次没有人解释「保存之后修改在哪」「推送之后谁能看到」「拉取回来的是什么」。
- 本故事不新增页面流程，只在前序故事已有的落点上加说明：「还不是成员」页（[ADMIN-US-237](ADMIN-US-237-space-switcher-routes-restore.md) 的 `not-member` 说明页）、实体页及其上方的上下文区（[ADMIN-US-238](ADMIN-US-238-team-space-entity-pages.md)、[ADMIN-US-249](ADMIN-US-249-working-branch-and-branch-chip.md)）、推送与拉取的结果提示（[ADMIN-US-229](ADMIN-US-229-explicit-push.md)、[ADMIN-US-230](ADMIN-US-230-explicit-pull-visible.md)）。「还不是成员」页同时承载加入的入口（[ADMIN-US-245](ADMIN-US-245-role-based-invite-landing-card.md) 交付后是粘贴邀请链接的输入框 `invite-paste` 与落地卡片）。
- 说明的内容以契约 C07 的状态表为准：修改（未推送）只存在于此设备；已推送的版本工作台内有查看权的成员可读（C09、D-24）；进入主干后其他成员拉取可见。见[下一版规则](../../collaboration-contract.md#下一版规则)与 [D-14～D-24](../../decisions.md#d-14单一数据通道)。

## 范围边界

### In Scope

- 「还不是成员」页：不是成员的账号登录后看到的那一页，一句话说明这里是团队共享的工作台、需要由工作台的管理员邀请加入，给出从邀请链接加入的入口；不显示任何工作台数据
- 工作台为空：实体页的空态，按有没有编辑权给出不同的说明（「从本机数据导入…」随 D-28 移除）
- 三条首次说明：第一次保存修改、第一次推送成功、第一次拉取到新版本
- 说明可关闭，关闭后不再出现；按账号记在此设备
- 说明不打断操作：不是对话框，不抢焦点，读屏可读

### Out of Scope

- 交互式教程、分步高亮、演示数据与示例工作台：不做
- 邀请落地卡片与粘贴框（[ADMIN-US-245](ADMIN-US-245-role-based-invite-landing-card.md)）、五个角色的一句话说明（[ADMIN-US-241](ADMIN-US-241-role-presets-member-management.md)）
- 出错路径的解释：停用原因（[ADMIN-US-227](ADMIN-US-227-sync-workbench-kernel-bindings-header.md)）、需要处理条目（[ADMIN-US-232](ADMIN-US-232-needs-attention-divergence-uncertain-session.md)）、被移出后的无权访问页与降权的说明（[ADMIN-US-233](ADMIN-US-233-permission-change-feedback.md)）；曾是成员、此设备留有锁定副本的账号看到的是无权访问页，不是「还不是成员」页
- 推送确认条上「谁能看到」的说明（[ADMIN-US-229](ADMIN-US-229-explicit-push.md)）；本故事的首次推送说明出现在推送成功之后
- 本机数据（`/local/…`）的开始页：不变
- 跨设备记住「已看过」、重新显示已关闭说明的入口：不在本轮
- D-25 取消：自助创建团队空间、创建向导与创建上限的三种呈现（[ADMIN-US-244](../../archive/collaboration/ADMIN-US-244-self-serve-team-space-lifecycle.md) 不交付）；空间切换器里「还没有团队空间」一行；空间列表页与切换器里置顶的个人空间（[ADMIN-US-266](../../archive/collaboration/ADMIN-US-266-personal-space.md) 不交付）；直接推送时主干位置上的说明（[ADMIN-US-261](../../archive/collaboration/ADMIN-US-261-direct-push-to-main.md) 不交付）

## 验收标准

| #   | 前置条件                                                                       | 操作                                                                                                                                  | 预期结果                                                                                                                                                                                                                                                                                                                   | 状态 |
| --- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 新账号，不是工作台的成员；另有一条发给本账号邮箱的有效邀请链接                 | 登录后打开站点根；再打开旧地址 `/collaboration` 与工作台页面的地址 `/pulls`（D-33 之前是 `/changes`）；在页面上粘贴那条邀请链接并加入 | 三处到同一张「还不是成员」页：一句话说明这里是团队共享的工作台、需要由工作台的管理员邀请加入，给出粘贴邀请链接的入口；粘贴后打开这条邀请，确认后成为成员并进入工作台。只用键盘可以到达并触发。加入之前页面不显示任何工作台数据，账号没有自动成为工作台的管理员；页面上没有「创建团队空间…」，也没有空间切换器（D-25 取消） | ✅   |
| 2   | 刚进入工作台，主干没有任何记录；编辑者与只读成员各一次                         | 打开任一实体页；编辑者随后新增并保存一条记录，再打开另一个实体页；再用筛选让有记录的列表没有结果                                      | 列表上方出现空态，写明这个实体还没有记录。编辑者的空态写明可以用列表的「+ 新增」录入，没有「从本机数据导入…」（D-28 已移除）；只读成员的空态写明有编辑权的成员可以添加，没有动作。保存第一条记录后该实体的空态消失，另一个实体仍显示空态；因筛选而没有结果时不显示这个空态                                                 | ✅   |
| 3   | 有编辑权，主干保护为需要审核；此账号在此设备没有关闭过首次保存的说明           | 保存第一条修改；不关闭说明，再保存一条；点「知道了」；之后再保存、刷新、在另一个实体页保存                                            | 第一次保存后，实体页上方出现一句说明：修改已保存在此设备的一条分支上（分支芯片显示它的名字），推送之前只有我能看到。没关闭时再次保存，说明仍在；点「知道了」后消失，此后保存都不再出现                                                                                                                                     | ✅   |
| 4   | 同上；没有关闭过首次推送的说明                                                 | 让一次推送失败；再推送成功                                                                                                            | 失败的那次不出现说明，也不算已看过。成功的那次，结果提示里多一句：已推送到云端的同一条分支，工作台的成员现在可以看到；送审并合并进主干后才成为正式数据。关闭后不再出现                                                                                                                                                     | ✅   |
| 5   | 任一角色；没有关闭过首次拉取的说明；编辑者另做一次，当前分支与主干新版本有冲突 | 先在 ↓0 时点一次拉取；待云端主干有新版本后再拉取                                                                                      | ↓0 的那次只显示已是最新，不出现说明。主干新版本出现在列表里的那次，结果提示里多一句：这些是已进入主干的修改，拉取不会覆盖我未推送的修改；关闭后不再出现。有冲突的那次主干版本没有并进列表，只有常驻提示说明，不出现这句，也不算已看过                                                                                      | ✅   |
| 6   | 账号甲在此设备关闭了三条说明                                                   | 同一设备换账号乙登录并做同样的操作；换回甲再做一遍；甲在另一个浏览器里登录再做一遍                                                    | 乙三条各看到一次；甲在此设备一条也不再看到；甲在另一个浏览器里会各再看到一次                                                                                                                                                                                                                                               | ✅   |
| 7   | 任一条说明正在显示；视口宽 1280 与 760 像素各一次                              | 只用键盘与读屏操作，并在说明出现时继续在表单里输入                                                                                    | 读屏读出说明一次，Tab 可以到达「知道了」；说明出现时焦点留在原处，正在输入的内容不受影响；两种宽度下说明都不遮挡同步组与表单的保存按钮                                                                                                                                                                                     | ✅   |
| 8   | 三端                                                                           | 以 Angular、React、Vue 三个应用为目标运行同一份用例，界面语言中文与英文各一遍                                                         | 「还不是成员」页、空态与三条说明的文案、出现时机与 testid 一致                                                                                                                                                                                                                                                             | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：单测已覆盖各 AC 的判定与渲染（下列）；三端浏览器用例 `rxdb-admin-template/packages/collaboration/e2e/shell/first-use.spec.ts`（AC#1～#7，`@bilingual`）已在全栈三端运行通过（react/angular/vue，中文与英文各一遍），逐条改 ✅。

- AC#1 ✅：`packages/collaboration/src/client/space-unavailable.spec.ts`「还不是成员（ADMIN-US-240 AC#1）」。
- AC#2 ✅：`packages/collaboration/src/client/space-empty-state.spec.ts`（`local-import-entry.spec.ts` 随 D-28 删除）；`e2e/shell/first-use.spec.ts`「工作台实体页的空态（AC#2）」断言编辑者空态没有导入入口；三端实体页 `apps/{react,angular,vue}/src/app/pages/entity-list-page.spec.*`「工作台实体页的空态（ADMIN-US-240 AC#2）」。
- AC#3～#6 ✅：`packages/collaboration/src/client/sync-workbench.spec.ts`「首次使用的说明（ADMIN-US-240）」、`hints.spec.ts`、`sync-group.spec.ts`「首次推送与首次拉取的说明」。
- AC#7 ✅：`hints.spec.ts`（常驻区域、元素不变、不抢焦点）、`sync-group.spec.ts`（同一个活动区域）。

复验：`cd rxdb-admin-template/packages/collaboration && npx vitest run src/client/hints.spec.ts src/client/space-empty-state.spec.ts src/client/local-import-entry.spec.ts src/client/space-unavailable.spec.ts src/client/sync-workbench.spec.ts src/client/sync-group.spec.ts`；三端实体页 `pnpm nx test rxdb-admin-template-{react,angular,vue}`；浏览器 `pnpm nx run rxdb-admin-template-fullstack-e2e:e2e -- e2e/shell/first-use.spec.ts`。

## 技术笔记

本节路径省略前缀 `rxdb-admin-template/`；`client/` 指 `packages/collaboration/src/client/`。

**记忆**

- 已关闭的说明记在 `localStorage`，按用户分键，值是说明标识的集合（首次保存、首次推送、首次拉取）。不进工作台的本机库：它与工作台的数据无关，也不该随推送上云。不进服务端：不新增命令。不用外壳偏好：偏好前缀 `aiao.workbench` 是设备共用的（[ADMIN-US-222](ADMIN-US-222-identity-bound-local-databases.md) 的技术笔记），会让换账号后看不到说明。
- 「第一次」的判定是「此账号在此设备没有关闭过」，不读历史。清浏览器数据或换设备后会再出现一次，AC#6 按此验收。
- 每次要显示之前现读一次，所以另一个标签页关闭过的说明，本页之后也不再出现。

**触发点**

- 都挂在 [ADMIN-US-227](ADMIN-US-227-sync-workbench-kernel-bindings-header.md) 内核的状态变化上，不在各页面里分别判断。
- 首次保存：一次本机写入（`TeamDatabase.onWrite`，含从本机数据导入）之后，当前位置的 ↑N 由 0 变为正。切换分支、拉取、更新分支引起的 ↑N 变化不触发。此时 ADMIN-US-249 让工作分支得到名字，说明里提到分支芯片（D-26 的状态栏交付后它在底部，说明不写位置）。说明没关闭时刷新，等下一次满足条件再出现。
- 首次推送：一轮推送结束且成功（内核的最近一轮结果）。失败、被停用原因拦下、取消确认条都不触发。
- 首次拉取：一轮拉取结束、成功，落地的主干版本数大于 0，且落地方式是「跟上」或「自动带入」（C07，主干新版本已出现在我正在看的列表里）。↓0 时的检查、只取回了当前分支云端版本的拉取、落入「常驻提示加一键更新」的拉取都不触发，也不算已看过：说明讲的是列表里新出现的主干修改，常驻提示那一种由 [ADMIN-US-230](ADMIN-US-230-explicit-pull-visible.md) 的常驻提示说明还有几个主干版本没有并入。
- 只读成员没有保存与推送，只会遇到首次拉取。

**落点**

- 首次保存的说明是一条非模态提示，协作包里的一份原生 DOM，挂在工作台布局的上下文区（ADMIN-US-238），紧挨 ADMIN-US-249 的上下文条。上下文条常驻说明修改去哪；这条说明只在第一次解释「保存不等于推送」。
- 首次推送与首次拉取的说明追加在 ADMIN-US-227 同步组的结果提示（`sync-result`）里，同一个活动区域只播报一次，不另起一处。
- 说明用 `role="status"`，不调用 `focus()`，不用对话框。标识：`hint-first-save`、`hint-first-push`、`hint-first-pull`，关闭按钮 `hint-dismiss`。
- 首次推送说明的后半句按工作台的主干保护与本人的合并权取下一步：需要审核与多级审批时写「送审并合并进主干后才成为正式数据」；无需审核时，没有合并权的成员写「请求合并、由有合并权的成员合并进主干后才成为正式数据」，同时持有编辑权与合并权的所有者写「合并到主干后才成为正式数据」（[ADMIN-US-262](ADMIN-US-262-one-step-submit-request-merge.md) 的一键合并）。保存第一条修改一律得到分支（C12），没有主干位置上的说明。

**「还不是成员」页**

- ADMIN-US-237 的工作台守卫对不是成员的账号显示 `space-unavailable` 的 `not-member` 说明页，交付时内容是现有的接受邀请表单与一句空态（`client/team-picker.ts` 里调用 `client/elements.ts` 的 `emptyState()`）。本故事把它的内容换成「还不是成员」页，标识 `onboarding-not-member`：一句话说明这里是团队共享的工作台、需要由工作台的管理员邀请加入，以及从邀请链接加入的入口。页面不显示工作台名与任何工作台数据（C12「一个工作台」）。旧空态由本故事移除。
- 曾是成员、此设备留有锁定副本的账号看到的是 ADMIN-US-233 的无权访问页（`no-access`），不是这一页；两页都给出从邀请链接加入的路径。ADMIN-US-237 AC#6、AC#7 只断言到达「还不是成员」页、能从邀请链接加入、账号没有成为管理员，换成本故事的内容后仍成立，不用改写；页面本身由本故事 AC#1 验收。
- 「还不是成员」页承载 ADMIN-US-245 的邀请落地卡片与粘贴邀请链接的输入框（标识 `invite-paste`，由 245 登记，位置在这一页）；245 交付之前沿用现有的接受邀请表单。离线时不是成员的账号到不了这一页（工作台守卫离线时按本机记录判定），加入本来就要联网。

**空态**

- 平台 `EntityList` 的空列表在表格里显示 `entity-empty-state`：「暂无数据」（`rxdb-model` 的 `common.noData`），能新增时再加「点击「+ 新增」开始录入第一条{实体名}」（`text.0d4d0cde26`）。这块内容在组件内部，没有可注入动作的插槽，也不能关掉。工作台实体页的页面壳（ADMIN-US-238）在该实体一条记录都没有时，在列表上方渲染产品空态，标识 `space-empty-state`，表格里平台那一块照旧。判定用该实体不带条件的记录数（三端 rxdb 绑定的 `useCount`），所以因筛选而没有结果时不会出现。
- 新增仍用 `EntityList` 自己的「+ 新增」：列表没有从外部打开新增表单的入参，空态只用文字指向它，不另写表单，也不模拟点击。产品空态补的是平台那一块没有的：「从本机数据导入…」按钮（调 [ADMIN-US-239](ADMIN-US-239-first-load-offline-import-local.md) 的入口，出现条件与它相同：ADMIN-US-267 下线本机库之后不出现，空态只剩文字），以及只读成员看到的「有编辑权的成员可以添加」。
- （D-28 之前的做法，导入已移除）空态不预先查询本机数据有没有可导入的记录：查询会连接本机数据库，而备份恢复要求先于连接（恢复只接受尚未连接的库）。有没有可导入的记录由导入预览回答。
- 有没有编辑权读 ADMIN-US-227 的 `useSpaceAccess()`。授权未知时按没有编辑权显示，并沿用平台「还没取到授权」的提示条。[ADMIN-US-242](ADMIN-US-242-role-based-visibility.md) 交付后改读功能权限表「写数据」一行的判定。工作台不提供归档（D-25），没有「空间已归档」的空态写法。

**文案与三端对称**

- 说明条、「还不是成员」页是协作包里的一份原生 DOM，词条进 `messages.ts`（中文与英文），受 [ADMIN-US-228](ADMIN-US-228-terminology-switch-e2e-migration.md) 的停用词门禁约束。实体页空态各端原生，词条在各端的 `i18n/page-messages.ts`，键名与文案三端相同。
- 本故事的标识（`onboarding-not-member`、`space-empty-state`、`hint-first-save`、`hint-first-push`、`hint-first-pull`、`hint-dismiss`）登记进 ADMIN-US-227 的 testid 契约；原来的 `onboarding-empty-spaces` 改名为 `onboarding-not-member`，`switcher-no-spaces` 随切换器取消。
- 每条说明一句话，不超过 60 个汉字，用计划「用户词汇」里的词。
- 浏览器用例一份，放在 ADMIN-US-225 的三端外壳用例目录；AC#4 的失败推送在浏览器里拦下下一次上传、按版本已变化（409 `stale`）明确拒绝（`e2e/shell/first-use.spec.ts` 的 `rejectNextUpload`）：命令入口暂时不可用（503）不行，客户端会自动重发，重发用尽是结果未确认，同一条分支的推送停用到确认为止（ADMIN-US-232）。
- 不新增服务端命令，不依赖平台新能力。

## 实现文件

- `rxdb-admin-template/packages/collaboration/src/client/hints.ts`（新增）—— 说明的记忆、文案与原生 DOM（含常驻区域 `hintSlot()`）；触发判定在 `client/sync-workbench.ts`（状态键 `hint`、命令 `dismissHint`、`lastResult.hint`）。
- `rxdb-admin-template/packages/collaboration/src/client/space-empty-state.ts`、`local-import-entry.ts`（D-28 删除）—— 实体页空态的判定与「从本机数据导入…」打开函数的登记，经 `@rxdb-admin-template/collaboration/auth` 导出。
- `rxdb-admin-template/packages/collaboration/src/client/mount.ts` —— 首次保存说明的常驻区域；给出或撤下导入的打开函数。
- `rxdb-admin-template/packages/collaboration/src/client/space-unavailable.ts`、`rxdb-admin-template/packages/collaboration/src/client/team-picker.ts` —— `not-member` 说明页的内容换成「还不是成员」页：说明与从邀请链接加入的入口，旧空态移除。
- `rxdb-admin-template/packages/collaboration/src/client/sync-group.ts`（ADMIN-US-227 新增）—— 结果提示里追加首次推送与首次拉取的说明；首次推送的后半句按主干保护与合并权取。
- `rxdb-admin-template/packages/collaboration/src/messages.ts` —— 「还不是成员」页与三条说明的中英文词条。
- `rxdb-admin-template/apps/react/src/app/pages/entity-list-page.tsx`、`rxdb-admin-template/apps/angular/src/app/pages/entity-list-page.ts` 与 `space-empty-state.ts`、`rxdb-admin-template/apps/vue/src/app/pages/entity-list-page.vue` 与 `space-empty-state.vue` —— 工作台实体页的空态。
- `rxdb-admin-template/apps/react/src/app/i18n/page-messages.ts` 及 Angular、Vue 的同名文件 —— 空态的词条。
- `rxdb-admin-template/apps/react/src/app/shell/`、`rxdb-admin-template/apps/angular/src/app/shell/`、`rxdb-admin-template/apps/vue/src/app/shell/` —— 工作台布局的上下文区承载首次保存的说明。

## References

- [统一工作台与外壳减负：改动清单](../../plans/unified-workbench-tasks.md)
- [同步、空间与分支体验重做：方案与实施计划](../../plans/sync-workbench-redesign-tasks.md)：体验原则、用户词汇
- [协作共享契约](../../collaboration-contract.md)：C07（状态表）、C09（可见性）、C12（一个工作台、主干保护三档）
- [Admin 产品决策](../../decisions.md)：D-15、D-24、D-25、D-26（D-21 由 D-25 取消）
- [ADMIN-EPIC-007](../../epics/ADMIN-EPIC-007.md)
- 前置：[ADMIN-US-237 进入共享工作台、路由与上下文恢复](ADMIN-US-237-space-switcher-routes-restore.md)（「还不是成员」页的落点 `not-member`）
- 前置：[ADMIN-US-249 工作分支：保存即有分支与顶栏分支芯片](ADMIN-US-249-working-branch-and-branch-chip.md)（分支芯片、上下文条）
- 前置：[ADMIN-US-238 工作台的实体页](ADMIN-US-238-team-space-entity-pages.md)（实体页壳与上下文区）
- 前置：[ADMIN-US-229 显式推送](ADMIN-US-229-explicit-push.md)、[ADMIN-US-230 显式拉取](ADMIN-US-230-explicit-pull-visible.md)（结果提示）
- 前置：[ADMIN-US-239 首次载入、离线浏览与从本机数据导入](ADMIN-US-239-first-load-offline-import-local.md)（「从本机数据导入…」入口随 D-28 移除，移除回归在那里）
- 落点所在的故事：[ADMIN-US-227 同步工作台内核、三端同名绑定与顶栏同步组](ADMIN-US-227-sync-workbench-kernel-bindings-header.md)（内核状态、`sync-result`、`useSpaceAccess()`）
- 同阶段：[ADMIN-US-245 邀请：按角色、落地卡片一键加入](ADMIN-US-245-role-based-invite-landing-card.md)、[ADMIN-US-241 角色预设与成员管理](ADMIN-US-241-role-presets-member-management.md)、[ADMIN-US-233 权限变化的即时反馈](ADMIN-US-233-permission-change-feedback.md)（无权访问页）
- 边界相邻：[ADMIN-US-228 术语一次切换与协作用例迁移](ADMIN-US-228-terminology-switch-e2e-migration.md)、[ADMIN-US-262 一步送审与请求合并](ADMIN-US-262-one-step-submit-request-merge.md)（无需审核时的合并到主干）、[ADMIN-US-267 本机工作台库下线](ADMIN-US-267-migrate-local-data-into-personal-space.md)
- D-25 不交付：[ADMIN-US-244 自助创建团队空间](../../archive/collaboration/ADMIN-US-244-self-serve-team-space-lifecycle.md)、[ADMIN-US-261 直接推送到主干](../../archive/collaboration/ADMIN-US-261-direct-push-to-main.md)、[ADMIN-US-266 个人空间](../../archive/collaboration/ADMIN-US-266-personal-space.md)
