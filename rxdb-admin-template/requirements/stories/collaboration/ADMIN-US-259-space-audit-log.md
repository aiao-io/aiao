---
id: ADMIN-US-259
title: 审计日志
status: Done
priority: Medium
epic: ADMIN-EPIC-007
created: 2026-11-29
updated: 2026-12-08
tags: [admin, audit, workbench, traceability, security, collaboration]
dependsOn:
  [
    ADMIN-US-213,
    ADMIN-US-237,
    ADMIN-US-241,
    ADMIN-US-242,
    ADMIN-US-243,
    ADMIN-US-245,
    ADMIN-US-248,
    ADMIN-US-253,
    ADMIN-US-254,
    ADMIN-US-257,
    ADMIN-US-258,
    ADMIN-US-272
  ]
capabilities: []
---

# 用户故事：审计日志

## 作为/我想要/以便

**作为** 需要追查「这份数据是谁、什么时候、怎么改成这样」的工作台成员与管理员
**我想要** 在工作台里有一页审计，用看得懂的话列出谁在何时对什么做了什么，能按类别和人筛选，能从一次合并追到当时的合并预览、批准与合并人
**以便** 出了问题不用读 JSON、不用找开发，自己就能查清

## 背景

- **D-25、D-26 改写（2026-12-01）**：标题由「空间审计日志」改为「审计日志」，「空间」读作工作台（[D-25](../../decisions.md#d-25废除空间统一进共享工作台取消直接推送以压缩合并进入主干)、[C12](../../collaboration-contract.md#c12统一工作台主干写入与压缩合并)）；审计页在站点根的 `/audit`，侧栏归「协作」组（[改动清单](../../plans/unified-workbench-tasks.md)「信息架构」，外壳按 [D-26](../../decisions.md#d-26外壳减负顶栏只留全局入口分支进底部状态栏推送与拉取合成一个按钮修改独立成页)）。审计的内容不变；随 D-25 取消的动作不再是要登记的事件：自助创建空间、空间改名、归档与恢复（ADMIN-US-244、ADMIN-US-271），直接推送与它的隐式记录（ADMIN-US-261）。无需审核时的一键「合并到主干」是 ADMIN-US-262 交付的普通命令，事件文案由 262 登记，归「进入主干」类别。
- 交付阶段：阶段 5，顺序与出口见[计划](../../plans/sync-workbench-redesign-tasks.md#分阶段交付)；归属 [ADMIN-EPIC-007](../../epics/ADMIN-EPIC-007.md)。阶段 5 的出口写明「历史可回看、审计可读」，前半句归 [ADMIN-US-258](ADMIN-US-258-version-history-compare-restore.md)，后半句归本故事。
- 现状（呈现）：审计藏在协作页「历史与审计」分区底部一个默认收起的折叠块里（协作包 `rxdb-admin-template/packages/collaboration/src/` 下的 `client/history-view.ts`，本节其余路径同此前缀）。展开后是四列表格：时间、操作者、动作、详情。动作是命令类型对应的短标签（`client/pr-view.ts` 的 `auditLabels`，不认识的类型原样显示内部名称）；详情是从名称、标题、状态等几个字段里拼出的一行，点开就是整段 JSON。看不出改动前后的值，对象只有内部标识，已不在工作台里的操作者显示成一段短标识（`client/format.ts` 的 `personName()`）。
- 现状（数据与读取）：每条改变状态的命令都追加一条审计，详情是整条命令加结果，剔除令牌摘要、邮箱、版本内容与数据模式清单（`server/engine.ts` 的 `auditDetails()`）；订阅与标记通知已读也各记一条。今天详情里没有变更前的值，例如改角色只有新的权限集合；阶段 3～5 由各命令的故事把变更前的值放进命令结果，随结果进入审计：角色调整（[ADMIN-US-241](ADMIN-US-241-role-presets-member-management.md)）、主干保护（[ADMIN-US-243](ADMIN-US-243-space-settings-protection-stages.md)）、分支改名与归档（[ADMIN-US-253](ADMIN-US-253-branch-management.md)）。读取经只读函数 `public.admin_audit_page()`（迁移 `202611180003_audit_archive.sql`），客户端每页 50 条、至多 100 条（`model.ts` 的 `auditPageSize`），只能按变更请求或讨论筛选，不能按动作或操作者筛选；可见范围是工作台内有查看权的成员，客户端角色对审计表只有 SELECT。
- 为什么要变：本轮新增了一批要留痕的动作——主干保护变更、分支的改名归档删除与移交、接替时的变更请求改指与「覆盖了主干的更新」、无需审核时的一键合并等（契约 C08～C10 与 C12，见[共享契约的下一版规则](../../collaboration-contract.md#下一版规则)）。它们的价值取决于事后查得到、读得懂。信息架构把「审计」列为侧栏「协作」组里对全体有查看权成员可见的一页，路由为站点根下的 `/audit`。
- 承接的旧验收：ADMIN-US-213 AC#2（审计的呈现与入口位置）。从主干版本追到合并预览、最终差异、冲突选择、批准与阻塞处理、规则修订与实际合并人这一承诺不变，由本故事 AC#5 在新页面上重新验收；ADMIN-US-213 AC#6 的隔离由 AC#8 重申（一个部署一个工作台，隔离的对象是非成员与已移出的成员）。旧故事保持 Done 留档，本故事交付时在对应旧 AC 旁注明接替关系。
- 与其他故事的关系。前序阶段：阶段 3～4 新增的动作（[ADMIN-US-272](ADMIN-US-272-leave-space-succession.md) 的退出工作台，[ADMIN-US-245](ADMIN-US-245-role-based-invite-landing-card.md) 的拒绝邀请）交付时只在 `auditLabels` 补了名称，本故事把它们并入登记表、写成可读句式。[ADMIN-US-248](ADMIN-US-248-space-scale-quota-retention.md)（阶段 4）的设置配额是不经命令产生的动作，执行者是部署身份。阶段 5 的「送审」是 `pr_state` 改为待审核（ADMIN-US-228 起界面叫送审）。同阶段：AC#1、AC#2 里分支的改名、归档、恢复、删除、移交与接替事件，分别由同在阶段 5 的 [ADMIN-US-253](ADMIN-US-253-branch-management.md)、[ADMIN-US-254](ADMIN-US-254-team-branches-transfer.md)、[ADMIN-US-257](ADMIN-US-257-succeed-reviewed-branch-with-trace.md) 产生，AC#5 跳转的历史页由 [ADMIN-US-258](ADMIN-US-258-version-history-compare-restore.md) 交付。这四条与阶段 3～4 的 243、245、248 都是本故事验收的前提：本故事的登记表与页面可以先合入，后合入的一方随命令登记事件文案，但 AC#1、AC#2、AC#5 要在它们都交付之后整体通过，本故事才标 Done。后续阶段：阶段 6 的送审命令与无需审核时的一键「合并到主干」（[ADMIN-US-262](ADMIN-US-262-one-step-submit-request-merge.md)）、批准并合并与自动合并（[ADMIN-US-263](ADMIN-US-263-single-screen-review-merge-checklist.md)）、「保留已有批准」开关（[ADMIN-US-264](ADMIN-US-264-keep-approvals-on-clean-advance.md)），以及阶段 7 的部署登记数据模式（[ADMIN-US-246](ADMIN-US-246-entity-space-declaration-schema-rollout.md)），审计文案由它们交付时登记。两种情形都由本故事的完备性测试（AC#3）保证不登记就过不了门禁。

## 范围边界

### In Scope

- 侧栏「协作」组的「审计」入口与审计页（`/audit`），对全体有查看权的成员可见
- 可读条目：谁、何时、做了什么、对象名称；有改动的写明改前与改后；技术详情折叠
- 事件文案登记表：覆盖阶段 5 及之前的全部事件类型；读到未登记的事件时原样呈现、不吞条目，漏登记由完备性测试挡在合入之前
- 审计只记有追责价值的内容：订阅与标记通知已读不再写审计，升级前写下的这两类不在页面上出现；评论类事件只记谁在哪条讨论里发表、编辑或删除了评论，不记正文，存量条目里的正文一并清除；审计详情按命令白名单收录
- 受邀人与已离开成员的称呼：写入时记一份脱敏邮箱（如 `j***@example.com`），对全体成员只显示脱敏形式
- 按类别与操作者筛选，筛选在服务端执行，分页不漏不重；筛选条件进地址
- 合并条目的追溯：变更请求、合并预览、冲突选择、批准与阻塞处理、主干保护修订、合并人、主干版本
- 新事件不刷新即出现；离线时的呈现
- 审计详情补充渲染所需的对象名称（只对新写入的事件）；读取并呈现各命令结果里的变更前的值
- 隔离与只读的负例

### Out of Scope

- 导出、外部归档与对接外部审计系统：不在本轮
- 收窄可见范围（例如只让管理员看）：不在本轮；有查看权即可看全部条目
- 修改、删除或重写审计：不提供（ADMIN-US-213 Out of Scope 继续成立）
- 按时间范围跳转与全文搜索：不在本轮
- 审计的归档策略与保留期：已由 ADMIN-US-217 交付
- 空间创建、改名、归档与恢复的事件，直接推送与它的隐式记录：D-25 取消（ADMIN-US-244、ADMIN-US-271、ADMIN-US-261 不交付），不登记
- 版本历史、版本对比与恢复：[ADMIN-US-258](ADMIN-US-258-version-history-compare-restore.md)；本故事把审计从历史页移出，并从条目链接过去
- 各动作本身及其是否留审计：归产生它的故事（主干保护 [ADMIN-US-243](ADMIN-US-243-space-settings-protection-stages.md)、分支管理 [ADMIN-US-253](ADMIN-US-253-branch-management.md)、移交 [ADMIN-US-254](ADMIN-US-254-team-branches-transfer.md)、接替 [ADMIN-US-257](ADMIN-US-257-succeed-reviewed-branch-with-trace.md)、一键合并到主干 [ADMIN-US-262](ADMIN-US-262-one-step-submit-request-merge.md)）；本故事只负责读得懂
- 变更请求页里单个讨论的处理历史：保持在原处，改用同一份登记表的文案
- 侧栏、路由守卫与无权访问页本身：[ADMIN-US-237](ADMIN-US-237-space-switcher-routes-restore.md)、[ADMIN-US-242](ADMIN-US-242-role-based-visibility.md)
- 本机工作台库（`/local/…`，下线之前）的操作记录：不在本轮，它没有服务端审计

### 前置的平台能力

- 不依赖平台新能力。审计是产品私有服务端的表与只读函数，不经平台的历史或活动索引。

## 验收标准

首发用当前工作台生成的新审计事件验收 AC#1、AC#4、AC#9，核对成员退出后的脱敏称呼、类别与操作者筛选和分页，以及订阅与标记通知已读不写审计、评论不留正文、受邀邮箱脱敏。下表中 AC#1 缺少操作者快照的旧成员事件、AC#4 的旧订阅与标记通知已读行、AC#9 带评论正文的存量行，以及对应验收记录，仅作为预演历史证据。见 [D-31](../../decisions.md#d-31首发无需旧版本升级)。

| #   | 前置条件                                                                                                                                                                                                                                                       | 操作                                                                                                                                                | 预期结果                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | 状态 |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---- |
| 1   | ADMIN-US-225 预置的只读成员与管理员；工作台里发生过成员角色调整、分支改名与一次合并，其中一名操作者之后已退出工作台                                                                                                                                            | 两人各自点侧栏「审计」                                                                                                                              | 两人都进入审计页，看到同一批条目，新的在上。每条写明谁、何时、做了什么与对象名称；有改动的写明改前与改后，例如把乙的角色由编辑者改为只读成员、把分支「报价调整」改名为「三季度报价」。时间显示相对时间并可查看完整时间。用词与契约 C07「词汇」一致；默认不出现 JSON 与内部标识；已退出的操作者显示为写入时记下的脱敏邮箱并标明已离开，升级前写入、没有这份记录的条目显示为已离开的成员加短标识；展开「技术详情」才列出事件标识、操作标识与对象标识                                                                 | ✅   |
| 2   | 工作台里依次发生过：可信初始化；邀请的创建、撤销、拒绝与接受，成员角色调整、退出与移出；主干保护变更；分支的首次推送、改名、归档、恢复、删除与移交；接替并覆盖了主干的更新；送审、退回修改、批准、撤销阻塞意见与合并到主干；部署方用部署命令设置了工作台的配额 | 打开审计，逐个类别筛选                                                                                                                              | 上述每一种事件都有一条可读条目，归在对应类别下，没有一条只显示动作的内部名称；事件文案登记表里没有空间创建、改名、归档、恢复与直接推送这几种动作。邀请的创建、撤销与拒绝写明受邀人的脱敏邮箱与角色，接受写明加入的成员；退出与移出写明是谁离开（移出另写明操作者）。主干保护变更写明改前与改后的档。接替的条目写明变更请求改指到了哪条分支，并逐处列出「覆盖了主干的更新」所在的记录与字段，记录用显示名、字段用标签。设置配额的条目写明版本数与存储配额各自的改前与改后，执行者显示为部署方，不显示为已离开的成员 | ✅   |
| 3   | 协作包的事件文案登记表                                                                                                                                                                                                                                         | 新增一种命令或系统事件而不登记文案，运行协作包的单元测试；另让审计页读到一条登记表里没有的事件                                                      | 单元测试失败，并指出缺少文案的事件类型。审计页把这条事件显示为未登记的事件并带上动作名，可以展开技术详情，其余条目不受影响，不丢条目                                                                                                                                                                                                                                                                                                                                                                               | ✅   |
| 4   | 审计超过 120 条，涉及多个类别与多名成员，其中有升级前写下的订阅与标记通知已读记录                                                                                                                                                                              | 先看默认视图；再选类别「成员与邀请」并把操作者选为乙，连续点「加载更早」到末尾；刷新页面；把地址发给另一名成员打开                                  | 列表里没有订阅与标记通知已读两类记录，升级前写下的也不出现。筛选后只出现符合条件的条目，不漏不重，每次加载 50 条，到末尾时写明没有更早的事件。筛选条件写在地址里，刷新后保持；另一名成员打开同一地址看到相同的筛选结果                                                                                                                                                                                                                                                                                             | ✅   |
| 5   | 一条变更请求经过冲突选择、一次退回修改后被撤销阻塞、两人批准后合并进主干                                                                                                                                                                                       | 在审计里展开「合并到主干」条目                                                                                                                      | 合并条目列出：对应的变更请求、所依据的合并预览、逐项的冲突选择、批准人、被撤销的阻塞意见及理由、当时的主干保护修订与实际合并人，并可跳到历史页的那个主干版本查看最终的字段差异。合并进来的主干版本说明呈现为「合并：〈变更请求标题〉」，与历史页、拉取摘要的写法相同，只标合并人；来源分支上的版本才标作者，两者分开显示。审计里没有直接推送的条目，也没有「〈推送说明〉 · 直接推送」的写法                                                                                                                        | ✅   |
| 6   | 甲开着审计页，一次是默认视图，一次筛选为「分支」                                                                                                                                                                                                               | 乙给一条分支改名；丙发表一条评论                                                                                                                    | 甲不刷新：默认视图里两条都出现在顶部，各出现一次；筛选为「分支」时只出现改名这一条                                                                                                                                                                                                                                                                                                                                                                                                                                 | ✅   |
| 7   | 分两个场景：甲已加载两页审计后断网；甲离线冷启动后直接打开审计地址                                                                                                                                                                                             | 查看页面，并尝试加载更早与切换筛选                                                                                                                  | 第一个场景：已加载的条目保留，页面写明离线与这些条目的读取时间，加载更早与筛选停用并写明需要联网；联网后恢复，条目不重复。第二个场景：页面写明查看审计需要联网，不显示空列表                                                                                                                                                                                                                                                                                                                                       | ✅   |
| 8   | 丙不是工作台的成员；丁刚被移出工作台；戊是工作台的管理员                                                                                                                                                                                                       | 丙与丁打开审计地址 `/audit`；两人以有效会话绕过界面直接调用审计分页读取与审计投影，传入工作台（工作区）的标识；戊直接对审计表发插入、修改与删除请求 | 丙看到「还不是成员」页，丁看到无权访问页，两页都不出现任何审计条目与工作台数据；读取函数返回空，投影返回零行。戊的三种写请求全部被拒，审计的条数与内容不变。任何条目与技术详情里都不出现邀请令牌、令牌摘要与受邀邮箱                                                                                                                                                                                                                                                                                               | ✅   |
| 9   | 本故事交付后，编辑者乙在一条讨论里发表一条评论、另发表一条后删除，并订阅一条变更请求、把一条通知标为已读；管理员戊邀请 jane@example.com 后撤销；另有一条升级前写下、带评论正文的讨论事件；只读成员丙                                                           | 丙与戊查看这些条目并展开技术详情；丙以有效会话绕过界面，经审计分页读取函数、审计投影与热表读取同样的事件                                            | 评论类条目写明谁在哪条讨论里发表或删除了评论，条目、技术详情与三处读取结果里都没有评论正文，删除了的那条与升级前的那条也一样。订阅与标记通知已读没有任何条目。邀请条目对两人都显示 `j***@example.com`，技术详情与读取结果里没有完整邮箱、邀请令牌与令牌摘要；戊在「邀请记录」页看得到完整邮箱                                                                                                                                                                                                                      | ✅   |
| 10  | 三端（Angular / React / Vue）；ADMIN-US-225 预置的角色账号                                                                                                                                                                                                     | 运行同一份用例：可读条目、类别筛选、合并追溯、实时出现与隔离负例，界面语言中文与英文各一遍                                                          | 条目文案、筛选结果与 testid 一致；只用键盘可以切换筛选、加载更早与展开技术详情；没有未翻译的文字                                                                                                                                                                                                                                                                                                                                                                                                                   | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：

- 三端全栈用例：`rxdb-admin-template/packages/collaboration/e2e/shell/audit-log.spec.ts`，带 `@bilingual` 的用例在中英文项目里各跑一遍；复验命令 `pnpm nx run rxdb-admin-template-fullstack-e2e:e2e -- audit-log.spec`。该文件里较早的用例已在 CI 全栈分片里通过；新增的「键盘与未翻译文字（AC#10）」、升级前旧行三条用例与键盘选下拉的修复目前只在本机运行过，Linux 分片尚无记录。
- 单测：`rxdb-admin-template/packages/collaboration` 下 `npx vitest run --maxWorkers=2 src/client/audit-text.spec.ts src/client/audit-view.spec.ts src/client/audit-timeline.spec.ts src/client/mount.spec.ts src/reader.spec.ts src/messages.spec.ts src/server/input.spec.ts src/server/audit-details.spec.ts src/server/engine.spec.ts`，另 `npx vitest run --maxWorkers=2 src/client/controller.spec.ts -t "audit timeline|审计时间线按筛选条件"`；以上均已实际跑过并通过。真实 PostgreSQL（Docker）上一次一个文件：`npx vitest run -c vitest.integration.config.mts src/server/audit-archive.integration.spec.ts`、`npx vitest run -c vitest.integration.config.mts src/server/read-projections.integration.spec.ts`（这两个文件本次没有重跑）；迁移登记 `node --test deploy/scripts/migrations.spec.mjs`。
- AC#1 ✅：用例「可读条目（AC#1 步骤一）」在 React 中英文项目通过（按 D-30 只在 React 上验收），覆盖两人同一批条目、新的在上，角色调整与分支改名的改前改后，相对时间与完整时间，默认没有 JSON 与内部标识、展开技术详情才列出标识，已退出操作者的脱敏邮箱与「已离开」；用词与契约 C07「词汇」一致：同一用例逐条核对「一键把分支……合并到主干」「首次推送了分支……」「给分支改了名」「退出了工作台」与角色名的写法，并按术语表（`src/glossary.ts`，与 C07 词汇逐行对应）对两人的审计页整页走查停用说法（`expectNoRetiredTerms`）。升级前写入、没有称呼记录的条目显示「已离开的成员」加短标识，由用例「升级前写入的条目（AC#1）」断言。
- AC#2 ✅：用例「成员与邀请（AC#2 步骤三）」覆盖邀请的创建、撤销、拒绝、接受、退出、移出与逐个类别筛选；「可读条目」「合并追溯」覆盖首次推送、改名、一键合并与合并；用例「主干保护、分支状态与审核（AC#2）：……」覆盖主干保护由需要审核改为多级审批的改前改后档，分支的归档、恢复与删除，送审、退回修改（带理由）、撤销阻塞意见（写明审核者与理由）与批准，逐个类别筛选、每条都是登记过的可读句子；登记表里没有空间创建、改名、归档、恢复与直接推送，由单测 `src/client/audit-text.spec.ts` 断言。收尾（ADMIN-US-254、248、257 的条目）：接替的结果与审计详情带逐处的覆盖位置（`overridden`：记录、字段与写入时的记录名称两部分，不含取值，至多 100 处，`src/server/tasks.ts` 的 `placeOf()`，记录名称规则抽成两端共用的 `schema.ts` 的 `recordNameParts()`），审计页在接替条目下列出 `audit-entry-overrides`（两个处数与逐处的「记录显示名 · 字段标签」，`src/client/audit-view.ts`），句子写明变更请求随之改指到更新后的分支；设置配额写明版本数与存储配额各自的改前与改后，没有覆盖值读作「部署默认值」（`audit-text.ts` 的 `quotaSentence()`）。单测在 `audit-text.spec.ts`、`audit-view.spec.ts`、`server/succession-trace.spec.ts`。浏览器用例「移交、设置配额与接替（AC#2 收尾）」（移交的发起、拒绝、接收与撤回四种句子写明分支、原所有者与接收方；部署方两次设置配额的改前改后、执行者显示为部署方；接替写明改指并列出「我的取值 · 名称」，不出现被覆盖的取值；停用词走查）在 CI「Admin React e2e」运行 47678695751 的 `react`、`react-en` 两个项目通过（按 D-30 只在 React 上验收），同一次运行里本文件其余用例照常通过。
- AC#3 ✅：单测 `audit-text.spec.ts` 的完备性用例（缺了哪种事件逐个列出）与 `input.spec.ts` 的命令清单用例通过；浏览器用例「未登记的事件（AC#3）」三端与英文项目通过，断言显示「未登记的事件」加动作名、技术详情可展开、其余条目不丢。
- AC#4 ✅：浏览器层：用例「筛选（AC#4，AC#10 的键盘）」与「地址里认不出的筛选（AC#4）」在 React 中英文项目通过（按 D-30 只在 React 上验收），覆盖类别加操作者筛选、逐页加载不漏不重、每次 50 条、末尾提示、刷新保持与另一名成员同址同结果；升级前写下的订阅与标记通知已读不出现，由用例「升级前写下的订阅与标记通知已读（AC#4）」断言（夹具服务向热表插入旧行并回报写入的行数；默认视图、按操作者筛选、读取函数含点名要这两种动作、投影与成员直接读热表都没有）。真实 PostgreSQL 层（验证层级要求）：`src/server/audit-archive.integration.spec.ts` 的「四种条件（不带筛选、单类别、单操作者、类别加操作者）逐页读完：跨热表与归档表不漏不重……」「升级前写下的订阅与标记通知已读不出现……」与「热表的行级策略与审计页同口径……」重跑通过。热表的行级策略同样排除存量订阅与已读（迁移 `202612100259_audit_hot_read_policy.sql`），这不在本条预期结果（列表）之内，是「交付阶段」步骤三第 5 项存量残留的处置。
- AC#5 ✅：用例「合并追溯（AC#5）」三端与英文项目通过，从冲突选择、退回修改、撤销阻塞意见、两人批准到合并，逐项断言合并追溯的各部分、主干版本「合并：〈标题〉」只标合并人、来源分支版本标作者、跳到历史页版本并展开字段差异、没有直接推送写法。D-32 之后历史并进「我的修改」页的历史页签，「跳到历史页」改为进入 `/my-changes/history?version=…`、那个版本在左栏标出、右栏是它的详情，合并追溯改成详情页头式的卡片（[ADMIN-US-276](ADMIN-US-276-github-style-collaboration-pages.md) AC#6），同一用例按新的落点断言。
- AC#6 ✅：用例「实时（AC#6）」三端与英文项目通过，默认视图与「分支」筛选两个页不刷新，改名与评论各出现一次、筛选页只出现改名。
- AC#7 ✅：用例「离线（AC#7 第一个场景，AC#10 的键盘）」与「离线冷启动（AC#7 第二个场景）」三端与英文项目通过，覆盖已加载条目保留、读取时间、加载更早与筛选停用且不发请求、联网后恢复不重复、冷启动写明需要联网且不显示空列表。
- AC#8 ✅：用例「隔离与只读（AC#8）」三端与英文项目通过，覆盖非成员与被移出成员的页面、审计分页读取与投影的空结果、管理员对审计表三种写请求被拒且内容不变、没有令牌与受邀邮箱。
- AC#9 ✅：用例「评论正文与脱敏邮箱（AC#9）」三端与英文项目通过，覆盖评论发表与删除条目、订阅与已读无条目、脱敏邮箱、读取函数、投影与热表三处没有正文与令牌、管理员在邀请记录页看到完整邮箱；升级前写下、带评论正文的存量讨论事件，由用例「升级前写下、带评论正文的讨论事件（AC#9）」三端与英文项目断言：夹具服务以服务端身份向热表插入带正文的发起讨论、回复与编辑评论，并在同一事务里执行审计迁移第 4 步的清除语句（从迁移文件里取，不另抄），只读成员与管理员看到的条目与技术详情、只读成员经读取函数、投影与热表读到的结果里都没有正文，旧事件本身还在。
- AC#10 ✅：三端、中英文项目都跑了可读条目、类别筛选、合并追溯、实时与隔离负例，另有停用词走查，键盘加载更早与展开技术详情通过；另有用例「键盘与未翻译文字（AC#10）」三端与英文项目：审计页整页（含展开的技术详情与合并追溯、筛选后的列表、下拉选项与属性文字，不含用户录入的内容）英文界面没有中文字符、中文界面没有残留的占位符与协作词条的英文句子；只用键盘加载更早、展开每一条技术详情与合并追溯，并用键盘在筛选下拉里（空格展开、方向键移动、回车选定）换类别与操作者、再换回全部，换了之后焦点仍在同一个下拉上。这条用例暴露并修掉了一个缺陷：在展开的下拉里回车选定时，change 发出的那一刻焦点在被选的 option 上，挂载方不认，重绘后焦点落到页面开头（`mount.ts` 的 `routeControlOf()` 改为取 option 所在的下拉，`mount.spec.ts` 有对应用例）。单测 `messages.spec.ts` 与 `audit-text.spec.ts` 保证词条键集一致。中文界面一侧的未翻译扫描只核对 `{vN}` 占位符与已登记的协作英文句子，短英文残留不在其内；键盘选下拉只在 macOS 的 Chromium 上验证过。
- 夹具：`rxdb-admin-template/packages/collaboration/scripts/e2e-fixtures.mjs` 的 `/__legacy-audit`（只有本机隔离栈提供，已部署目标返回 404）、`src/server/legacy-audit-fixture.ts`（单测 `legacy-audit-fixture.spec.ts`）与 `e2e/support/audit.ts` 的 `insertLegacyEvents()`。
- 尚未交付（不在 AC 内）：ADMIN-US-213 AC#2 旁的接替注记（步骤四）。

验证层级：AC#8、AC#9 的直接读写在真栈（Supabase 加命令入口）上断言，AC#4 的筛选分页在真实 PostgreSQL 上跨热表与归档表断言；单测或浏览器层通过不算。

## 交付阶段

| 步骤               | 内容                                                                                                                                                      | 对应 AC                           |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| 1 页面与文案登记表 | 侧栏入口与审计页、事件文案登记表与未登记事件的原样呈现、完备性测试、实时出现与离线、隔离负例；读取沿用现有 `admin_audit_page()`，页面先只有不带筛选的列表 | AC#1、AC#3、AC#7、AC#8            |
| 2 服务端筛选与索引 | 读取函数的动作与操作者参数、排除订阅与已读、筛选索引与部分索引、按筛选条件分时间线与游标、筛选条件进地址                                                  | AC#4、AC#6                        |
| 3 写入侧与合并追溯 | 审计详情的命令白名单、订阅与已读不再写审计、存量评论正文的清除、对象名称与脱敏邮箱快照、合并追溯的展开区                                                  | AC#2、AC#5、AC#9；AC#1 的脱敏称呼 |

三步可以分开合入，AC#10 的三端用例随每一步补齐；全部 AC 通过、且背景里列出的前提故事都已交付后才标 Done。

## 技术笔记

未带前缀的路径相对协作包源码 `rxdb-admin-template/packages/collaboration/src/`；以 `rxdb-admin-template/` 开头的是仓库根路径。

- **不新增命令，要改一个只读函数、一段审计写入和客户端呈现**。
- **事件文案登记表**（新增 `client/audit-text.ts`）。以审计的动作名为键，每项给出类别与一个渲染函数：输入事件与上下文（成员、角色常量、实体与字段标签），输出句子片段与可点的对象链接。`client/pr-view.ts` 的 `auditLabels` 与 `auditLabel()` 并入这张表，变更请求页的讨论处理历史改从这里取文案。读到未登记的动作（新服务端先于新前端上线时会出现）原样呈现：显示「未登记的事件」加动作名，可展开技术详情，不丢条目。这不是吞错的兜底：漏登记在合入之前就被下一条的完备性测试挡住。
- **完备性测试**。全集是 `server/input.ts` 里 `shapes` 的键（需要导出键清单），减去服务端导出的「不写审计的命令」（`subscribe`、`read_notice`，见下文「审计只记有追责价值的内容」），加上一份服务端导出的「不经命令产生的审计动作」清单。本故事交付时这份清单有两项：`server/engine.ts` 的 `bootstrap`，以及 ADMIN-US-248 的设置配额（部署命令写入，动作名由 248 导出，建议 `set_quota`）。ADMIN-US-245 的拒绝、ADMIN-US-272 的退出、ADMIN-US-262 的送审与一键合并到主干都是命令，自动进入全集；之后不经命令产生的新动作由产生它的故事追加进清单。单元测试逐个断言登记表里有对应项、类别不为空、渲染结果不含内部名称。之后任何故事新增命令而不登记，这条测试即失败。
- **执行者是部署身份**。ADMIN-US-248 的设置配额与 ADMIN-US-246 的部署登记数据模式，执行者记为部署身份，不是任何成员：`actor_id` 是固定前缀 `deploy:` 加这次运行的标识（流水线里是发布 ID），写法由 248 首先定下、246 沿用。执行者解析不到成员时先看前缀：是部署身份则显示「部署方」并在技术详情里给出运行标识，否则才按下文显示为已离开的成员。设置配额的详情带两项配额的改前与改后值（248 写入），AC#2 据此呈现。246 的部署登记沿用 `schema` 动作名，登记表里 `schema` 的渲染函数按执行者区分「成员登记数据模式」与「部署升级数据模式」，后一句由 246 交付时补。
- **类别是客户端概念**。登记表导出「类别 → 动作名清单」，筛选时把所选类别展开成动作名数组交给读取函数。类别固定六个：工作台、成员与邀请、分支、变更请求与审核、进入主干、讨论。归类：工作台含初始化、主干保护、数据模式与设置配额；成员与邀请含邀请的创建、撤销、接受与拒绝，角色调整与退出；分支含首次推送与上传、另存为新分支、改名、归档、恢复、删除、移交与接替；变更请求与审核含建变更请求、送审、生成合并预览、批准与退回修改、撤销阻塞意见；进入主干含合并与无需审核时的一键合并到主干（ADMIN-US-262 登记）；讨论含评论、回复、编辑与处理讨论。
- **读取函数加筛选**（新迁移）。`public.admin_audit_page()` 今天的六个参数里只有变更请求与讨论两个筛选。增加动作名数组与操作者两个带缺省值的参数（缺省为空），并在任何条件下都不返回 `subscribe`、`read_notice` 两种动作（升级前写下的存量行）；投影 `public.admin_audit_events` 同样排除这两种；`CREATE OR REPLACE` 不能改参数表，迁移里先删旧签名再建新的，避免 PostgREST 在两个重载之间无法裁决。两个读取来源（`read-source.ts` 的 `supabaseReadSource()` 与 `server/pg-read.ts`）都按参数名调用，新参数有缺省值，旧前端的调用照常解析。
- **筛选不能退化成扫全表**。现有分页靠 `(team_id, app_id, seq)` 索引逆序取上限，读的行数只与页大小有关（ADMIN-US-217 AC#6）。热表 `public.admin_audit` 与归档表 `admin_private.audit_archive` 各加三个索引：`(team_id, app_id, action, seq)` 供只按类别筛选，`(team_id, app_id, actor_id, seq)` 供只按操作者筛选，`(team_id, app_id, actor_id, action, seq)` 供两者同时筛选。按类别筛选时，函数对所选的每个动作各自带上限地逆序取、再合并取前一页，读的行数只与页大小和所选动作数有关；不能先按动作取、再在结果里筛操作者，那样读的行数随该动作的总量增长。
- **存量的订阅与已读用排除而不是枚举**。若把其余已登记的动作逐个列给函数，前端还不认识的新动作就永远出现不了，AC#3 的原样呈现落空。所以函数固定排除这两种动作，两张表各加一个部分索引 `(team_id, app_id, seq) WHERE action NOT IN ('subscribe', 'read_notice')`，不带筛选时沿它逆序取，读的行数仍只与页大小有关，未登记的动作照样出现。选了类别时，未登记的动作不属于任何类别，不出现。
- 在 5 万条审计的库上按不带筛选、单类别、单操作者、类别加操作者四种条件复测每页耗时，口径同 ADMIN-US-217 AC#6。迁移幂等，登记到 `rxdb-admin-template/deploy/migrations.json`。
- **审计详情要带上渲染所需的名称**。`engine.ts` 的 `auditDetails()` 今天只有命令加结果。变更前的值不在本故事补：角色调整前的权限集合（ADMIN-US-241）、主干保护变更前的阶段配置（ADMIN-US-243）、分支改名与归档前的值（ADMIN-US-253）都由各自的命令放进结果，本故事的登记表读它们；主干保护的改前与改后档位用 ADMIN-US-243 的 `protectionOf()` 从新旧两份阶段配置推导，角色名用 ADMIN-US-241 的角色常量由权限集合反查，不等于任何预设时写「自定义」。本故事补的是对象当时的名称：`auditDetails()` 收录各命令附带的一段对象快照（分支名、变更请求标题），只对新写入的事件生效。存量事件没有这些字段时，对象名称取当前已加载的元数据里的名称，取不到就显示短标识；改前值不显示。审计对全体有查看权的成员可读，快照里只放这些成员本来就读得到的内容。
- **审计只记有追责价值的内容**。今天每条改变状态的命令都追加一条审计，详情是整条命令加结果，`auditExcluded` 只对顶层的四个键（令牌摘要、邮箱、版本内容、数据模式清单）做浅层删除，嵌套的字段与评论正文都会进审计。本故事改三处：
  1. `subscribe` 与 `read_notice` 不再写审计：它们是个人行为，没有追责价值（`server/engine.ts` 的 `execute()` 按服务端导出的「不写审计的命令」清单跳过；回执照常写，幂等不受影响）。
  2. 详情由黑名单改为按命令的白名单：每类命令列出可进审计的字段与结果字段，未列出的不收录，嵌套对象同样按白名单取。`thread`、`reply`、`edit_comment` 只收讨论、评论与变更请求的标识、是否删除、是否必须处理与被提及人，不收 `body`：评论正文是作者可以删除的内容，删除后（`server/discussion.ts` 把 `comment.body` 置空）不应还留在全员可读的审计里。邀请令牌、令牌摘要、邮箱、版本内容与数据模式清单不在任何白名单里。
  3. 存量行里的评论正文：本故事的迁移从热表与归档表里这三种动作的详情中删去 `body` 一个键，其余不动。这是对存量审计内容唯一的一次改写，理由同上；之后审计仍只追加。
- **操作者与对象里的人名**。`public.admin_members` 只列有效成员，已退出或被移出的人解析不到邮箱。不为此放宽成员投影，也不把完整邮箱写进审计：新写入的事件带操作者的脱敏邮箱快照，邀请的创建、撤销、拒绝与接受另带受邀人的脱敏邮箱，移出带被移出者的。脱敏规则：保留本地部分的第一个字符，其余换成 `***`，域名保留（`jane@example.com` 记为 `j***@example.com`），写入时由服务端算出，完整邮箱不进审计，因此不能还原。显示时先看成员投影：仍是有效成员的显示当前名称；解析不到的显示快照并标明已离开；升级前写入、没有快照的显示「已离开的成员」加短标识。持有 manage 的成员要看完整的受邀邮箱，经「邀请记录」页（ADMIN-US-245，`public.admin_invitations` 只对他们开放）。
- **审计页**（新增 `client/audit-view.ts`，协作包的一份原生 DOM）。`client/history-view.ts` 里的 `auditTimeline()` 与 `auditSummary()` 移除，历史页只留版本历史。`client/audit-timeline.ts` 的 `AuditTimeline` 今天假定「已加载的是完整日志的一个连续后缀」，用已加载条数与总数比较判断是否还有更早的事件；带筛选时这个假定不成立，改为每组筛选条件一条时间线，是否还有更早的事件看读取返回的游标。
- **实时**。每条改变状态的命令的广播都带 `audit` 类别（`server/signal.ts` 的 `broadcastOf()`），客户端今天按修订号重读最近一窗（`client/controller.ts` 的 `recentAudit`）。带筛选时按当前筛选条件重读第一页并与已加载的条目按事件标识去重。页面不显示事件总数：版本行的 `audit_count` 含升级前写下的订阅与已读记录，与列表的条目数对不上，带筛选时也没有与可见条目相等的读取来源（体验原则「徽标数等于清单行数」）。
- **合并追溯用现有读面**。合并审计的详情里有变更请求与合并预览的标识；冲突选择与策略修订在 `public.admin_candidates`，批准、退回与撤销阻塞在 `public.admin_reviews`，合并产生的主干版本经 `public.admin_commits.candidate_id` 对上。条目展开时才读（`controller.ts` 的 `prDetail()` 与 `candidateContent()`），读不到时显示占位，不阻塞列表。主干版本的说明与人物经 ADMIN-US-230 新增的 `client/format.ts` 的 `versionLabel()` 呈现：服务端写的「Merge 」前缀不出现，写作「合并：〈变更请求标题〉」并只标合并人，与拉取摘要、「我的修改」页、合并后的结果提示和历史页（[ADMIN-US-258](ADMIN-US-258-version-history-compare-restore.md)）同一写法；直接推送的版本写法随 D-25 删去（C12「词汇与计量」）；来源分支上的版本标作者。本故事不另写格式化。主干版本按压缩合并只有一个父（[ADMIN-US-275](ADMIN-US-275-squash-merge-single-parent-main.md)），分支上的各版本经变更请求记下的来源分支与来源头追溯。
- **离线**。审计不进本机库，只在内存缓存里。断网后保留已加载的条目并标明读取时间；冷启动离线没有任何缓存，页面只写明需要联网。不把审计写进本机库。
- **隔离不靠界面**。非成员调用读取函数得到空（函数内先判 `admin_private.can_read()`），投影 `public.admin_audit_events` 两支各自按成员资格过滤，热表有行级策略；客户端角色对审计表没有写权限，专用角色只有 INSERT。AC#8 的负例直接打这些读写面，沿用 ADMIN-US-225 的「以页面里的会话直接调用只读投影」助手。
- **三端对称**。登记表、筛选状态、时间线与页面都在协作包里；在 ADMIN-US-237 导出的路由清单里加 `audit` 段（地址 `/audit`，菜单分组为「协作」），三端路由表与侧栏从清单生成，各端只提供宿主页面；侧栏菜单项按 ADMIN-US-242 的功能权限表声明所需权限为 read。筛选条件与地址的互转在协作包里实现，三端用各自的路由读写查询参数，参数名进对称性测试。文案进 `messages.ts` 的词条目录。
- **testid**（登记进 ADMIN-US-227 的契约）：页面 `audit-page`；条目 `audit-entry`，带 `data-action`、`data-category` 与 `data-registered`（未登记的事件为 `false`）；条目里的 `audit-entry-details`（技术详情）与 `audit-entry-trace`（合并追溯的展开区）；筛选条的 `audit-filter-category`、`audit-filter-actor`；`audit-load-more` 与到末尾时的 `audit-end`；离线说明 `audit-offline`；侧栏菜单项沿用路由清单生成的菜单标识 `space-audit`（清单统一加 `space-` 前缀）。
- 用例：`rxdb-admin-template/packages/collaboration/e2e/collaboration.spec.ts` 今天没有对审计折叠块的界面断言，审计内容是经只读投影断言的，这些断言不动。`openView()` 里「历史与审计」这个分区名随审计移出而失效，由 ADMIN-US-258 与本故事各自改到新页面。审计页的界面用例全部新增，放 ADMIN-US-225 的外壳用例目录 `e2e/shell/`。

- **步骤一的实现取舍**。页面沿用控制器现有的审计时间线（最近一窗加按游标读的更早页，是否还有更早看已加载条数与审计总数），只加一个不发请求的读法 `loadedAuditEvents()` 供离线呈现；按筛选条件分时间线、按游标判断是否还有更早随步骤二的筛选一起改（`client/audit-timeline.ts`、`client/controller.ts`）。完备性的全集由 `server/input.ts` 导出：`commandTypes`、`unauditedCommands`（`subscribe`、`read_notice`）与 `systemAuditActions`（`bootstrap`）；登记表的键类型是「写审计的命令加初始化」，新增命令不登记时类型检查也失败。
- **默认做法（待产品确认）：订阅与标记通知已读不写审计提前到步骤一**。登记表按「命令类型减不写审计的命令」取全集，引擎若还写这两种，页面上就会出现登记表里没有的条目，与完备性测试的口径对不上。代价：升级前写下的这两类存量行在步骤二的迁移排除它们之前，审计页上显示为「未登记的事件」加动作名；步骤一与步骤二宜一起部署。
- **默认做法（待产品确认）：改前与改后接在句子后面写作「改前 → 改后」**，没有改前时写「改为 改后」，例如「调整了 乙 的角色：编辑者 → 只读成员」「给分支改了名：报价调整 → 三季度报价」。理由：同一种写法覆盖角色、主干保护的档与分支名，改前缺失时句子仍通顺；改前与改后另在 `audit-entry-change` 里，三端用例按它断言。
- **默认做法（待产品确认）：拒绝邀请的操作者显示为「受邀人」**（`audit-entry-actor` 的 `data-state="invitee"`），不显示为已离开的成员。理由：拒绝邀请的人从来不是成员；步骤三写入脱敏邮箱快照后显示那份快照。
- **默认做法（待产品确认）：升级前的主干保护事件没有档位时，改后的档由命令里的阶段推导**（命令里的阶段就是改后的配置），改前不写。理由：推导依据的是事件里记下的配置，不是猜测。
- **默认做法（待产品确认）：技术详情另列操作者标识**（故事列的是事件、操作与对象标识）。理由：已离开的成员只显示短标识时，追查要用完整标识；技术详情默认收起，不影响「默认不出现内部标识」。
- **默认做法（待产品确认）：离线冷启动打开 `/audit` 显示审计页自己的「查看审计需要联网」**（`audit-offline` 的 `data-reason="never-loaded"`），不用其他云端页面共用的「需要联网」说明（`space-online-required`）。理由：AC#7 要求写明「查看审计需要联网」，两种离线状态在同一个页面、同一个 testid 下。
- **默认做法（待产品确认）：一键合并到主干的句子写分支名**（「一键把分支〈名称〉合并到主干」），经变更请求的合并写变更请求标题。理由：一键合并没有单独送审的变更请求，分支名是成员认得的对象。
- **默认做法（待产品确认）：侧栏「历史与审计」改名为「历史」**，与信息架构「协作：变更请求、分支、历史、审计」一致；审计是紧跟其后的单独一项。
- **步骤二的实现取舍**。迁移 `rxdb-admin-template/supabase/migrations/202612060259_audit_log.sql` 删去六个参数的旧签名、建八个参数的 `admin_audit_page()`（新增 `p_actions text[]`、`p_actor_id text`，缺省为空），投影 `admin_audit_events` 与读取函数的各个分支一律排除订阅与标记通知已读；投影与读取函数原先的定义从 `202611180003_audit_archive.sql` 移到这条迁移，免得整套重跑时旧迁移再建回旧签名、PostgREST 在两个重载之间无法裁决（PGRST203）。按类别筛选时对每个动作各自带上限逆序取再合并，读的行数只与页大小和所选动作数有关；只按操作者的索引 `(team_id, app_id, actor_id, seq)` 也带排除这两种动作的条件，按操作者筛选时读的行数同样与存量的订阅与已读多少无关。存量评论正文的清除不在这条迁移里，随步骤三追加（届时回滚说明一并改）。控制器为每组筛选条件留一条时间线（`client/audit-timeline.ts` 的 `AuditFeed`，键由动作与操作者组成），修订号变化后只重读正在看的那组的第一页、按事件标识并入；第一页整页都比已加载的新时从这一页重新开始，期间读到的更早一页不再相接即丢弃。地址里的查询经 `client/space-route.ts` 进位置（`SpaceRouteState.search`），三端宿主本来就把完整地址交给路由桥，不需要改。
- **默认做法（待产品确认）：地址里认不出的筛选条件写明是哪几项、列表暂不显示，给出「清除筛选，查看全部事件」**（`audit-filter-unknown`、`audit-filter-reset`），不悄悄丢掉也不当作不筛。理由：悄悄丢掉会显示与地址不符的结果，转发地址的人与收到的人看到的不一样。认不出包括：不是六个类别之一的类别、不是工作台有效成员的操作者（已离开的成员不在下拉里）、同一参数给了多次；参数取值为空等于不筛。
- **默认做法（待产品确认）：离线时两个筛选停用并写明需要联网**（`data-disabled-reason="offline"`），离线说明改为「当前离线：显示的是 {时刻} 读到的条目；加载更早的事件与切换筛选需要联网」。理由：换筛选要读服务端，离线时换了也读不到；与加载更早同一种停用写法。
- **默认做法（待产品确认）：筛选条的取值只来自地址，不进表单草稿**。理由：筛选写在地址里，刷新与转发都靠地址还原；草稿会让地址与下拉不一致。
- **默认做法（待产品确认）：筛选下拉有焦点时照常重绘，重绘后焦点接回同一个下拉**（`data-route-control`，挂载方接回），不像输入框那样推迟到失焦。理由：换了条件之后焦点不能掉到页面开头（AC#10 只用键盘），推迟又会让新条件的结果停在占位上；代价是展开着的原生下拉碰上实时重绘会收起，取值不丢。
- **默认做法（待产品确认）：游标仍按投影 `admin_audit_events` 把事件标识换成写入顺序**，读取函数不另收事件标识。代价：这一步的查询计划依赖统计信息（集成测试在量行数前先 `ANALYZE`）；若线上发现游标查询走错索引，可改为由读取函数自己解析游标。
- **步骤三的实现取舍**。白名单与快照在新增的 `server/audit-details.ts`：`auditFields` 的键类型是「写审计的命令」（命令类型减 `subscribe`、`read_notice`），新增一种写审计的命令而不写白名单 tsc 不过；字段类型排除七个永不收录的键（`body`、`description`、`tokenHash`、`email`、`commits`、`schema`、`resolutions`）。详情的形状是 `type`、`operationId`、白名单里的命令字段、由命令算出的条数（推送与另存的 `commitCount`、合并预览的 `resolutionCount`）、`result`（白名单里的结果字段）与 `snapshot`（`actor`，按命令另有 `branch`、`request`、`invitee`、`role`、`member`、`reviewer`）。快照在 `engine.ts` 的 `execute()` 里由命令执行之后的局部状态算出，只读这条命令本来就加载的行，不另读库；操作者的称呼取成员行里存下的邮箱（拒绝邀请的人取存下的邀请），不取会话令牌里的邮箱声明。合并另记 `approvedBy`（计入的批准人，与合并条件同一份 `stageAssignment()` 归入，在执行之后的状态上算）与快照的 `people`（批准人、撤销阻塞意见的人与被撤销的审核者、合并预览生成者的脱敏邮箱）。已有用例与页面读到的字段都留着（期望版本、合并的 `expectedSource`、主干保护的改前阶段、接替的新旧起点、合并时的策略与审核记录等）。初始化的详情是初始管理员、主干保护档与操作者快照。合并追溯在 `client/audit-view.ts`：主干版本直接取合并结果里的 `head`，不再经 `admin_commits.candidate_id` 反查；变更请求不在已读到的团队页里时经 `loadPr()` 读一次；记录显示名取自合并预览的结果，字段标签取自数据模式。
- **默认做法（待产品确认）：存量评论正文由迁移清除**（`202612060259_audit_log.sql` 第 4 步，热表与归档表里 `thread`、`reply`、`edit_comment` 三种动作的详情删去 `body` 一个键）。不可逆：回滚这条迁移不会把正文放回去，只能从备份恢复；`deploy/migrations.json` 里登记为不可回滚。存量的变更请求说明（`pr`、`submit`、`merge_branch` 的 `description`）不在这一步清除，故事只要求正文。
- **默认做法（待产品确认）：详情里保留幂等键与期望版本**（`operationId`、`expectedHead`、`expectedRevision` 等）。理由：它们不是个人数据，追查并发冲突要用，已有用例也读它们。
- **默认做法（待产品确认）：脱敏形式一律小写**，按最后一个 `@` 切分，首字符按码点保留（多字节字符整字保留）；不是邮箱时按内部错误抛出（调用方只传校验过的邮箱）。
- **默认做法（待产品确认）：角色调整也记被调整成员的脱敏邮箱**（故事只要求移出），撤销阻塞意见记被撤销的审核者。理由：被调整的人之后离开时，角色调整的句子仍认得出是谁。
- **默认做法（待产品确认）：讨论类事件的快照只有变更请求标题、没有分支名**。理由：讨论只锁变更请求，快照只读已加载的行。回复、编辑与删除评论、处理与重新打开讨论的句子写明在哪条变更请求里（AC#9「谁在哪条讨论里」），取快照里的变更请求标题；变更请求页的讨论处理历史共用同一句子，同样写出标题。升级前写下的回复与编辑没有快照、详情里也没有变更请求标识，只写做了什么。
- **默认做法（待产品确认）：合并追溯的批准人只列合并时服务端记下的计入批准（`approvedBy`）**：与合并条件同一份归入，每人只看最新一条结论、授权代次没变的有效批准（计入阶段的与有效而暂不计入的都列）；浏览器看不到合并那一刻的授权代次，不按审核记录重算。升级前写下的合并只有全部审核记录（`result.approvals`），批准人写「没有记下」。被撤销的阻塞意见列合并之前的全部撤销；一键合并不经批准，写「没有批准」。追溯里之后离开了工作台的人写合并时记下的脱敏邮箱，没有记下的写「已离开的成员」加短标识。各项没读到时显示同一个占位「还没读到」（`data-state="pending"`），不区分读取中与读不到；读不到的变更请求不重复读。
- **步骤三的威胁分析（安全审查）**。
  1. 进入审计的个人数据：操作者、受邀人、被调整的成员与被撤销阻塞意见的审核者的脱敏邮箱（只有首字符与域名），合并另有批准人、撤销阻塞意见的人、被撤销的审核者与合并预览生成者的脱敏邮箱；成员标识（含合并计入的批准人 `approvedBy`）；用户录入的分支名、变更请求标题、退回修改与撤销阻塞意见的理由、审批阶段名。不进入：完整邮箱、邀请令牌与令牌摘要、评论正文、变更请求说明、版本内容、数据模式清单与冲突选择的取值（只记条数）。
  2. 白名单只放行列出的键；没列下一层的键只收原始值，取到对象即按内部错误抛出（命令失败、不写半条审计），嵌套对象不会整块进审计；命令里多带的键（含伪造的 `snapshot`）一律不收，快照只由服务端算出，客户端伪造不了称呼与对象名称。操作者的称呼取成员行里存下的邮箱（接受邀请时向认证服务确认过，之后不随认证邮箱改变），拒绝邀请的人取存下的邀请；会话令牌里的 `email` 声明不进审计——否则在自动确认改邮箱的部署上，成员可以在操作前改邮箱、决定自己离开之后被怎样称呼，令牌没有邮箱声明时还会让每条写审计的命令失败。合并计入的批准人由服务端按合并条件同一份归入算出，界面不按审核记录重算，不会把退回修改过、批准已作废的人列为批准人。
  3. 谁读得到：与步骤二相同，有查看权的成员经读取函数（先判 `admin_private.can_read()`）、投影（按成员资格过滤）与热表（行级策略）读；本步骤没有改任何授权、视图或安全定义函数，客户端角色仍不能写审计。
  4. 脱敏不可逆：完整邮箱不经过审计，同首字符、同域名的不同邮箱记成同一个形式；残留风险是小团队里首字符加域名可能认得出人，读者本来就是同一工作台的成员，可接受。持有 manage 的成员看完整受邀邮箱仍只经「邀请记录」页。
  5. 存量残留：升级前写下的订阅与标记通知已读留在热表里；读取函数与投影排除它们，热表的行级策略 `admin_audit_read` 在成员资格之外同样排除这两种动作（迁移 `202612100259_audit_hot_read_policy.sql`），成员直接读热表读不到它们。策略原在 `202611160001` 里每次重跑都 DROP 再 CREATE，在本迁移里改会在倒序整套重跑时被还原，所以创建语句从 `202611160001` 移到了 `202612100259`（做法同投影与读取函数从 `202611180003` 移到本迁移），整套按名称顺序或倒序重跑都停在同一条；存量事件里的变更请求说明同样留着。
  6. 合并追溯只读现有读面（变更请求详情、合并预览内容、版本内容与分支历史），展开才读，读不到显示占位，不挡列表，也不放宽任何读取权限。

## 实现文件

- `rxdb-admin-template/supabase/migrations/202612060259_audit_log.sql`（新增）—— `admin_audit_page()` 增加动作与操作者两个参数并替换旧签名，读取函数与 `admin_audit_events` 排除订阅与已读，热表与归档表各加三个筛选索引与一个排除这两种动作的部分索引；删去存量评论类事件详情里的 `body`（随步骤三追加）
- `rxdb-admin-template/supabase/migrations/202611180003_audit_archive.sql` —— 投影与读取函数的旧定义移到上面的迁移，整套重跑不再建回旧签名
- `rxdb-admin-template/supabase/migrations/202612100259_audit_hot_read_policy.sql`（新增）—— 热表 `admin_audit` 的行级策略 `admin_audit_read` 在成员资格之外排除订阅与标记通知已读，与投影、读取函数同口径
- `rxdb-admin-template/supabase/migrations/202611160001_collaboration.sql` —— 策略的创建语句移到上面的迁移，整套重跑不再建回只判成员资格的旧写法
- `rxdb-admin-template/deploy/README.md` —— 迁移清单与回滚说明加上新迁移
- `rxdb-admin-template/deploy/migrations.json` —— 登记新迁移的回滚说明
- `rxdb-admin-template/packages/collaboration/src/client/audit-text.ts`（新增）—— 事件文案登记表、类别与未登记事件的原样呈现
- `rxdb-admin-template/packages/collaboration/src/client/audit-view.ts`（新增）—— 审计页：条目、技术详情、筛选条、合并追溯的展开区、离线与空态
- `rxdb-admin-template/packages/collaboration/src/client/history-view.ts` —— 移除 `auditTimeline()` 与 `auditSummary()`
- `rxdb-admin-template/packages/collaboration/src/client/pr-view.ts` —— `auditLabels`、`auditLabel()` 移到登记表，讨论处理历史改用登记表
- `rxdb-admin-template/packages/collaboration/src/client/audit-timeline.ts` —— 按筛选条件分时间线，是否还有更早的事件改看游标
- `rxdb-admin-template/packages/collaboration/src/client/controller.ts` —— 审计读取带筛选（`auditFeed()`、`loadEarlierAuditFeed()`）；修订号变化后按当前筛选重读第一页
- `rxdb-admin-template/packages/collaboration/src/client/space-route.ts`、`rxdb-admin-template/packages/collaboration/src/client/mount.ts` —— 位置带上地址的查询，审计页按查询读筛选并经路由导航
- `rxdb-admin-template/packages/collaboration/src/reader.ts` —— `audit()` 与 `auditRows()` 传动作与操作者
- `rxdb-admin-template/packages/collaboration/src/model.ts` —— `AuditQuery` 增加动作与操作者
- `rxdb-admin-template/packages/collaboration/src/server/audit-details.ts`（新增）—— 按命令的白名单、永不收录的键、脱敏邮箱 `maskEmail()` 与写入时的快照；`audit-details.spec.ts` 是它的单测
- `rxdb-admin-template/packages/collaboration/src/server/engine.ts` —— `auditDetails()` 改为按命令的白名单收录，带对象快照（对象当时的名称）与脱敏邮箱快照；`execute()` 对不写审计的命令跳过审计
- `rxdb-admin-template/packages/collaboration/src/server/input.ts` —— 导出命令类型清单、「不写审计的命令」清单（`subscribe`、`read_notice`）与「不经命令产生的审计动作」清单（`bootstrap` 与 ADMIN-US-248 的设置配额），供完备性测试取全集
- `rxdb-admin-template/packages/collaboration/src/messages.ts` —— 各事件的句式、类别名、筛选条与离线说明的词条
- `rxdb-admin-template/apps/react/src/app/router.tsx`、`rxdb-admin-template/apps/angular/src/app/app.routes.ts`、`rxdb-admin-template/apps/vue/src/app/router.ts` —— 审计页的宿主；路由由 ADMIN-US-237 的路由清单生成，清单里加 `audit` 段（`/audit`）
- `rxdb-admin-template/apps/react/src/app/shell/workbench-menu.tsx`、`rxdb-admin-template/apps/angular/src/app/shell/workbench-menu.ts`、`rxdb-admin-template/apps/vue/src/app/shell/workbench-menu.ts` —— 菜单对称性测试补上「协作」组的「审计」（菜单项由路由清单生成）
- `rxdb-admin-template/packages/collaboration/src/client/audit-text.spec.ts`（新增）—— 完备性测试与各事件的句式
- `rxdb-admin-template/packages/collaboration/src/client/audit-timeline.spec.ts` —— 带筛选的分页与去重
- `rxdb-admin-template/packages/collaboration/src/server/engine.spec.ts` —— 对象快照与脱敏邮箱的内容；白名单之外（含嵌套对象里）的字段与评论正文不收录；订阅与已读不写审计
- `rxdb-admin-template/packages/collaboration/src/server/audit-archive.integration.spec.ts` —— 筛选后的分页跨热表与归档表不漏不重，读的行数有界
- `rxdb-admin-template/packages/collaboration/src/server/read-projections.integration.spec.ts` —— 非成员与被移出成员读不到审计，客户端角色写不了审计
- `rxdb-admin-template/packages/collaboration/e2e/collaboration.spec.ts` —— `openView()` 里「历史与审计」分区名的引用随审计移出而改
- `rxdb-admin-template/packages/collaboration/e2e/shell/`（由 ADMIN-US-225 新增的目录）—— 三端的审计页用例与负例；`e2e/support/audit.ts` 是它们的助手（脱敏形式按故事的规则在用例里独立算出）

## References

- [统一工作台改动清单](../../plans/unified-workbench-tasks.md)（信息架构：`/audit` 与侧栏「协作」组）
- [同步、空间与分支体验重做：方案与实施计划](../../plans/sync-workbench-redesign-tasks.md)
- [协作共享契约](../../collaboration-contract.md)：C06 的审计可追溯性、C08 功能权限表（浏览审计所需权限为 read）、C09 各转换的审计要求、C10「修改保护级别」与配额的规定（设置配额留审计，执行者记为部署身份）、C12（「空间」读作工作台；压缩合并后历史与审计经变更请求追溯到分支上的版本）
- [决策 D-14～D-24](../../decisions.md#d-14单一数据通道)：D-18、D-20（接替登记时的「覆盖了主干的更新」留审计）；[D-25](../../decisions.md#d-25废除空间统一进共享工作台取消直接推送以压缩合并进入主干)
- [ADMIN-EPIC-007](../../epics/ADMIN-EPIC-007.md)
- 前置：[ADMIN-US-213 提交历史、合并审计与版本恢复草稿](ADMIN-US-213-history-audit-restore.md)（AC#2 的呈现与入口由本故事接替；AC#6 的隔离保留）
- 前置：[ADMIN-US-237 进入共享工作台、路由与上下文恢复](ADMIN-US-237-space-switcher-routes-restore.md)（路由清单与无权访问页）
- 前置：[ADMIN-US-241 角色预设与成员管理](ADMIN-US-241-role-presets-member-management.md)（角色名、角色调整结果带变更前的权限）、[ADMIN-US-242 按角色显隐：菜单、路由、顶栏与页面入口同一口径](ADMIN-US-242-role-based-visibility.md)（功能权限表）
- 同阶段（验收前提）：[ADMIN-US-258 版本历史、对比与恢复](ADMIN-US-258-version-history-compare-restore.md)（历史页，审计从它移出）、[ADMIN-US-253 分支管理：列表、改名、归档、恢复与删除](ADMIN-US-253-branch-management.md)、[ADMIN-US-254 团队分支：看见同事在改什么，并能移交](ADMIN-US-254-team-branches-transfer.md)、[ADMIN-US-257 接替已送审的分支并留痕](ADMIN-US-257-succeed-reviewed-branch-with-trace.md)
- 前序阶段（其中 243、245、248 是验收前提）：[ADMIN-US-243 主干保护：三档与审批阶段配置](ADMIN-US-243-space-settings-protection-stages.md)（`protectionOf()`、策略结果带变更前的阶段配置）、[ADMIN-US-245 邀请：按角色、落地卡片一键加入](ADMIN-US-245-role-based-invite-landing-card.md)（「邀请记录」页）、[ADMIN-US-248 工作台规模、配额与保留](ADMIN-US-248-space-scale-quota-retention.md)（设置配额与部署身份）、[ADMIN-US-272 退出工作台与接任](ADMIN-US-272-leave-space-succession.md)、[ADMIN-US-230 显式拉取：主干落地并立即可见](ADMIN-US-230-explicit-pull-visible.md)（`versionLabel()`）、[ADMIN-US-228 术语一次切换与协作用例迁移](ADMIN-US-228-terminology-switch-e2e-migration.md)（术语切换与词条）、[ADMIN-US-225 三端全栈验收基座、角色预置账号与旧验收证据连续性](ADMIN-US-225-fullstack-acceptance-base-evidence-continuity.md)
- 后续：[ADMIN-US-262 一步送审与请求合并](ADMIN-US-262-one-step-submit-request-merge.md)（送审与一键合并到主干）、[ADMIN-US-263 审核一屏完成：合并条件清单、批准并合并与自动合并](ADMIN-US-263-single-screen-review-merge-checklist.md)、[ADMIN-US-264 主干无冲突前进时保留已有批准（空间开关）](ADMIN-US-264-keep-approvals-on-clean-advance.md)、[ADMIN-US-246 实体接入工作台：声明、启动期校验与数据模式升级](ADMIN-US-246-entity-space-declaration-schema-rollout.md)（各自登记审计文案）、[ADMIN-US-275 压缩合并：每次合并在主干上只留一个单父版本](ADMIN-US-275-squash-merge-single-parent-main.md)（合并版本的形状与追溯）
- 已取消：[ADMIN-US-244 自助创建团队空间与空间生命周期](../../archive/collaboration/ADMIN-US-244-self-serve-team-space-lifecycle.md)、[ADMIN-US-261 直接推送到主干](../../archive/collaboration/ADMIN-US-261-direct-push-to-main.md)、[ADMIN-US-271 空间改名、归档与恢复](../../archive/collaboration/ADMIN-US-271-space-rename-archive-restore.md)（D-25 不交付，它们的事件不再登记）
- 旧故事：[ADMIN-US-217 协作服务生产部署与运维闭环](ADMIN-US-217-production-deployment-operations.md)（审计归档与分页的有界读取）
- 旧故事：[ADMIN-US-203 团队操作权限与服务端隔离](ADMIN-US-203-permission-server-isolation.md)（审计表直写一律拒绝）
- 旧故事：[ADMIN-US-219 协作读取、实时与身份校验改用 Supabase 原生能力](ADMIN-US-219-supabase-native-read-realtime.md)（只读投影与广播）
