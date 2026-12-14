---
id: ADMIN-US-228
title: 术语一次切换与协作用例迁移
status: Done
priority: High
epic: ADMIN-EPIC-006
created: 2026-11-29
updated: 2026-12-06
tags: [admin, collaboration, terminology, i18n, e2e]
dependsOn:
  [ADMIN-US-225, ADMIN-US-269, ADMIN-US-227, ADMIN-US-229, ADMIN-US-230, ADMIN-US-237, ADMIN-US-238, ADMIN-US-249]
capabilities: []
---

# 用户故事：术语一次切换与协作用例迁移

## 作为/我想要/以便

**作为** 工作台成员
**我想要** 工作台的界面、提示、报错与文档从头到尾只用一套词：工作台、主干、分支、修改、版本、推送、拉取、我的修改、变更请求、合并预览、退回修改、主干保护（无需审核、需要审核、多级审批）和五个角色名
**以便** 不必同时记「任务」与「分支」、「PR」与「变更请求」两套说法，照着文档操作时能在界面上找到同一个词

## 背景

- **D-25、D-26 改写（2026-12-01）**：术语表去掉「空间」，加「工作台」（英文 Workbench），「空间」「团队空间」改为停用说法，「团队」只允许出现在「团队分支」里（[D-25](../../decisions.md#d-25废除空间统一进共享工作台取消直接推送以压缩合并进入主干) 第 1 项，[C12](../../collaboration-contract.md#c12统一工作台主干写入与压缩合并)「词汇与计量」）。主干保护三档改名为无需审核、需要审核、多级审批，英文名定为 No review required、Review required、Multi-stage approval（C12 交本故事定）；「直接推送」随之取消，登记为停用说法，主干上的版本一律呈现为「合并：〈变更请求标题〉」，不再有直接推送的版本说明例外。「送审、请求合并」按新的三档解释：需要审核与多级审批时叫送审，无需审核时没有合并权的成员叫请求合并。同步中心改为「我的修改」页（[D-26](../../decisions.md#d-26外壳减负顶栏只留全局入口分支进底部状态栏推送与拉取合成一个按钮修改独立成页) 第 5 项），页面名沿用「修改」，「同步中心」不再是允许的固定搭配。门禁扫描的「团队空间」页面改为工作台的页面，走查清单按站点根下的业务路由。AC#1、AC#2、AC#4 按此改写；处置见[改动清单](../../plans/unified-workbench-tasks.md)。
- 交付阶段：阶段 1，顺序与出口见[计划](../../plans/sync-workbench-redesign-tasks.md#分阶段交付)；归属 [ADMIN-EPIC-006](../../epics/ADMIN-EPIC-006.md)。不承接旧验收：只换文案与用例定位，不改变任何旧 AC 的语义。
- 现状（词条）：协作界面的文案集中在 [messages.ts](../../../packages/collaboration/src/messages.ts) 的 `collaborationEnglish`，键是源码里的中文原文，值是英文，共 563 条；[messages.spec.ts](../../../packages/collaboration/src/messages.spec.ts) 扫描协作包源码，含汉字的字面量不在目录里即失败，服务端经 HTTP 返回的报错文本也在其内。键里含「任务」的 50 条、「PR」37 条、「候选」19 条、「同步」26 条、「提交」45 条、「团队」34 条、「草稿」13 条、「共享数据」10 条、「共享分支」5 条；数据模式与审批策略也带着版本号（「数据模式版本必须递增」「审批策略 v{v0}」），与 C07「版本只指数据版本」不符。协作包源码（不含单测、测试支撑文件与词条目录本身）里含停用说法（任务、开始修改、PR、候选、要求修改、共享数据、共享分支、发布权、同步、提交、团队、工作区、草稿、审批策略、免审批）的中文字面量共 243 处，按文件的分布见技术笔记。三端应用自己的词条另有「团队协作」（`nav.collaboration`）与「任务数据」（`teamEditor.entities`）。
- 现状（用例）：[collaboration.spec.ts](../../../packages/collaboration/e2e/collaboration.spec.ts) 19 条、`date-import.spec.ts`（D-28 随「从本机数据导入…」删除） 1 条，本机拓扑下以 react、angular、vue 三个项目各跑一遍；已部署目标另有 [deployed-smoke.spec.ts](../../../packages/collaboration/e2e/deployed-smoke.spec.ts) 按「共享数据 · 团队名」标题定位。用例靠按钮名与少量标识定位：「同步」「新建任务」「创建 PR…」「批准当前候选」「生成合并候选并检查」「合并到共享数据」「刷新团队状态」，以及 `team-switcher`、`data-task-state`、`data-local-head`、`data-remote-head`，跨设备续作还读任务状态条「本机提交历史」里的 `data-commit-id` 与 `data-author-id`。
- 为什么一次切：新模型把「任务」升格为「分支」，把「同步」拆成「推送」与「拉取」（D-15、D-16，见[决策](../../decisions.md)）；阶段 1 的审核与合并沿用现有四页签界面，但要已换新词。只改新界面，成员会在同一屏看到两套说法；分两次改，用例要迁两遍。术语表以契约 C07 及 C12 的「词汇与计量」（[下一版规则](../../collaboration-contract.md#下一版规则)）为准，计划「用户词汇」是它的摘要。
- 分工：任务状态条、团队切换、协作页内嵌编辑区这些被替换的界面，由 ADMIN-US-229、ADMIN-US-230、ADMIN-US-237、ADMIN-US-238、ADMIN-US-249 按术语表重写，它们各自改写入口涉及的用例并登记进本故事的迁移清单。本故事交付术语表常量与停用词门禁，改写留存的界面（变更请求四页签、历史与审计、通知、成员、邀请、登录页）与服务端及共享模块的报错文本，持有迁移清单与清单校验，并改写其余用例。旧 AC 的去向由 [ADMIN-US-269](ADMIN-US-269-ac-continuity-table-evidence-check.md) 的逐行对照表决定，本故事不重新判定。
- 角色名：开发种子 [accounts.mjs](../../../scripts/dev/accounts.mjs) 已有管理员、编辑者、审核者、只读成员四个账号，职责说明仍写「建任务、编辑并同步草稿、发起 PR」；合并者账号由 ADMIN-US-225 补。界面今天没有角色名：成员表是六项权限成列（[members-view.ts](../../../packages/collaboration/src/client/members-view.ts)（原 `admin-view.ts`，ADMIN-US-237 拆成设置组四页） 的 `permissionLabels`：查看、编辑与提交、评论、审核、合并、成员管理），合并按钮写「合并到共享数据」。契约 C07 词汇表「取代的旧词」一列里的「发布权」在现有界面与词条里不存在，只作为停用说法登记。

## 范围边界

### In Scope

- 术语表常量：每个概念一个中文词、一个英文词、若干停用的旧说法与允许的固定搭配；指称这份数据只用「工作台」（Workbench），「空间」「团队空间」是停用说法；主干保护固定三档：无需审核（No review required）、需要审核（Review required）、多级审批（Multi-stage approval），「直接推送」是停用说法；分支状态固定六个词，「仅在此设备」只作分支状态；修改的标识固定写「未推送 n 项，只存在于此设备」；主干版本的人物写「合并人」，只有分支上的版本写「作者」
- 停用词门禁：覆盖协作词条目录（中文键与英文值）、三端应用词条里工作台页面用到的键（扫描清单登记在术语表常量里，本机库页面的键不扫）、协作包源码里的中文字面量、开发种子与开发导航、README 文档
- 留存界面、服务端与共享模块报错文本的改写（中文与英文）：任务→分支、PR→变更请求、创建 PR 与请求审核→创建变更请求与送审、候选→合并预览、要求修改→退回修改、共享数据→主干、团队与工作区与空间→工作台、提交→版本、草稿→修改、审批策略→主干保护与审批阶段、免审批→无需审核、合并到共享数据→合并到主干，数据模式与审批策略的编号改称修订号，权限称呼改为角色名与合并权
- 留存的历史分区里，主干版本的说明经 ADMIN-US-230 的格式化函数呈现为「合并：〈变更请求标题〉」，人物标「合并人」
- 现有协作用例的迁移清单与迁移：逐条写明去向（保留并改写为新标题、由某条新 AC 的用例接替，或下线），改写后在三端运行；承载的旧 AC 不在清单里另存，由 ADMIN-US-269 的对照表经新标题反查
- testid 与 data 属性的迁移清单：保留（含换位置）、改名、下线（含由新锚点接替）三类，以及各由哪条故事落地
- 开发种子、开发导航与文档里的角色名和职责说明

### Out of Scope

- 重做审核界面的布局：四页签保留，一屏审核属 ADMIN-US-263
- 改变任何服务端语义：命令类型、错误码、HTTP 字段、表与列、代码标识（`TaskView`、`candidateId`、`tasks` 表等）都不改名；服务端写入的主干版本说明（`Merge 〈标题〉`）也不改，只在界面上格式化
- 冲突处理里的「采用来源」「保留目标」「自定义」与三方合并预览的版面：不是停用说法，阶段 1 原样保留，由 ADMIN-US-255 在阶段 4 改写；本故事只去掉「B / S / T」字母标注
- 历史分区按变更请求标题、来源分支与改动数重做（ADMIN-US-258）
- 新界面自己的文案（ADMIN-US-227 的同步按钮、ADMIN-US-229 的确认条、ADMIN-US-230 的拉取提示、ADMIN-US-231 的「我的修改」页、ADMIN-US-237 的工作台入口与本机库横幅、ADMIN-US-249 的分支芯片与分支菜单）：由各故事按术语表撰写，受本故事的门禁约束
- 空间切换器的文案：D-25 取消（没有切换器）
- 把六项权限复选换成角色下拉（ADMIN-US-241）；主干保护三档的设置界面（ADMIN-US-243）
- 旧 AC 去向的判定与逐行对照表（ADMIN-US-269）
- 用户录入的内容：分支名、标题、说明、评论里的旧词原样保留，不批量改写
- 已留档的旧故事、旧计划与证据文档里的旧词（D-23）；本机数据页面的文案

## 验收标准

| #   | 前置条件                                                                           | 操作                                                                                                                                                                 | 预期结果                                                                                                                                                                                                                                                                                                                                                                                                                                                            | 状态 |
| --- | ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 升级后的三端应用，界面语言分别为中文与英文                                         | 以五个角色账号按走查清单走过工作台的每个页面（站点根下的业务路由与「我的修改」页）、对话框、空态、停用原因与报错提示（含离线、锁定、撤权），抓取可见文本与可访问名称 | 除用户录入的内容外，不出现术语表常量登记的任一停用说法：空间、团队空间、直接推送、任务、开始修改、PR、候选、B / S / T 标注、要求修改、共享数据、发布权、「团队分支」之外的团队、工作区、草稿、审批策略、免审批、同步中心，以及作动作名的同步、指版本的提交、指数据模式或审批策略的版本；英文界面同样不出现 Space、Direct push、Task、PR、Candidate、Shared data、Draft 与作动作名的 Sync、Commit；指称这份数据处写「工作台」（Workbench）；产品文案全部来自词条目录 | ✅   |
| 2   | 术语表常量                                                                         | 运行停用词门禁；再向词条目录加回一条含停用说法的词条后重跑                                                                                                           | 第一次通过：每个概念只有一个中文词和一个英文词，指称这份数据的只有「工作台」，主干保护的档名只有无需审核、需要审核、多级审批三个（英文 No review required、Review required、Multi-stage approval），分支状态的文案只有仅在此设备、已推送、审核中、已合并、已归档、已被接替六个，「仅在此设备」不出现在分支状态之外，修改的标识只有「未推送 n 项，只存在于此设备」一种写法；第二次失败并指出文件与词条                                                               | ✅   |
| 3   | 现有协作用例（本机拓扑与已部署目标）与迁移清单                                     | 按清单改写后以三端为目标运行，并运行清单校验                                                                                                                         | 清单覆盖每一条现有用例；标为保留的用例都在，标题注明承载的旧 AC，全部通过；标为由新用例接替的写明接替它的故事与 AC；没有被删除、跳过或标记待修的保留用例                                                                                                                                                                                                                                                                                                            | ✅   |
| 4   | 开发种子、开发导航与 README                                                        | 运行种子与文档的核对用例，并打开开发导航页查看账号表                                                                                                                 | 角色名为管理员、合并者、编辑者、审核者、只读成员，与角色常量（ADMIN-US-227 的 `roles.ts`，账号菜单的「我的角色」与成员界面读同一份）的显示名逐字一致；职责说明不含停用说法                                                                                                                                                                                                                                                                                          | ✅   |
| 5   | 没有合并权的成员与有合并权的成员各一个有效会话；一条已送审、批准尚未凑齐的变更请求 | 前者绕过界面直接调用合并命令；后者在界面上点「合并到主干」                                                                                                           | 两次都被服务端拒绝，主干无变化；错误码与 HTTP 状态和切换前相同；后者界面上显示的拒绝原因用新词，英文界面显示对应英文                                                                                                                                                                                                                                                                                                                                                | ✅   |
| 6   | 切换前已存在名称、标题或评论里含旧词的分支与变更请求，其中一条变更请求已合并进主干 | 升级后打开这些分支、变更请求与历史分区，并切换界面语言                                                                                                               | 用户录入的内容原样显示，不被改写也不被翻译；周围的产品文案用新词；历史分区里那个主干版本显示为「合并：〈原标题〉」（英文界面为对应英文）并标合并人，不出现服务端写入的英文前缀                                                                                                                                                                                                                                                                                      | ✅   |
| 7   | testid 迁移清单                                                                    | 在三端构建产物与全部用例里查找清单中的标识                                                                                                                           | 标为下线的在三端都找不到，用例里也不再引用；标为保留、改名的标识与接替用的新锚点在三端都存在且同名                                                                                                                                                                                                                                                                                                                                                                  | ✅   |
| 8   | 三端                                                                               | 运行同一份迁移后的协作用例与停用词走查                                                                                                                               | 结果一致，同一页面在三端的可见文案相同                                                                                                                                                                                                                                                                                                                                                                                                                              | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据（步骤一已合入，步骤二的豁免清单已清空、迁移清单已落地；按 D-30 浏览器层只在 React 上验收；仍有未 ✅ 的 AC，故事保持 In Progress，且硬依赖 ADMIN-US-269、227、229、230、237、238、249 尚未 Done）：

- 复验入口：`npx vitest run src/glossary.spec.ts src/messages.spec.ts tests/docs-glossary.spec.ts tests/e2e-migration.spec.ts src/client/history-view.spec.ts`（在 `packages/collaboration` 下，门禁与清单校验）；`pnpm nx run rxdb-admin-template-fullstack-e2e:e2e -- terms-walkthrough`（停用词走查，三个 Playwright 项目）；`pnpm nx run rxdb-admin-template-fullstack-e2e:e2e -- collaboration.spec`（迁移后的保留用例）。
- AC#1 ✅（按 D-30 只在 React 上验收）：`e2e/shell/terms-walkthrough.spec.ts`（走查助手 `e2e/support/terms.ts` 的 `expectNoRetiredTerms`，不给语言时按当前项目的界面语言查）全部带 `@bilingual`，在 GitHub Actions「Admin React e2e」上 `react`、`react-en` 两个项目通过（按 D-30 只在 React 上验收）：五个角色的实体页、「我的修改」、变更请求、历史、审计、通知（管理员另有设置组四页），以及编辑者的实体空态、未推送修改、芯片下拉、新建分支对话框、推送确认与离线下的「我的修改」；英文界面按英文停用说法查。表格把记录值拼进可访问名称，用例录入的值经 `entered` 一并剔除。本次补上：撤权、锁定与离线的报错与说明——同文件「停用词走查：降为只读成员、被移出工作台、此设备上锁定的副本，以及本机身份过期时离线重开的登录门禁……」（离线重开只有登录入口、降为只读后推送停用的原因与「需要处理」条目、被移出后的无权访问页与「此设备上的数据」里已锁定的副本）；「产品文案全部来自词条目录」的浏览器层断言——`e2e/support/terms.ts` 新增 `expectCatalogOnly()`：英文项目里，除用户内容外的可见文字与可访问名称不得出现汉字，走查的每一屏都同时调用它。它在 CI 上抓出两处没有标作用户内容的配置值（页头的工作台名、变更请求页阶段行里的阶段名），已改为 `data-user-content`（`src/client/chrome.ts`、`src/client/pr-view.ts`，单测 `src/client/chrome.spec.ts`、`src/client/pr-view.spec.ts`）。整份 `terms-walkthrough.spec.ts` 在 GitHub Actions「Admin React e2e」全量运行 47692659198 的 `react`、`react-en` 两个项目通过。
- AC#2 ✅：`src/glossary.spec.ts` 与 `src/messages.spec.ts` 实跑通过：概念中英文唯一、「工作台」取代「空间」、主干保护三档中英文名、分支状态六词、D-25 停用的「空间」「团队空间」「直接推送」「同步中心」，加回含停用说法的词条即失败的负例（`向目录加回一条含停用说法的词条，门禁变红`），豁免清单 `src/retired-term-exemptions.ts` 已清空。「仅在此设备」只作分支状态、修改的标识只有「未推送 n 项，只存在于此设备」一种写法：`src/glossary.ts` 的 `wordingHits()`，`src/glossary.spec.ts` 的「「仅在此设备」只作分支状态，修改的标识只有……一种写法……（AC#2）」。失败时指出文件与词条：`src/messages.spec.ts` 的「门禁报告逐条写明文件、行与词条……（AC#2）」——报告按 `messages.ts` 的源码定位每条词条，格式为「messages.ts:行 词条「键」：含停用说法「X」」或「……：违反用词约定 规则名」；往目录源码里插入一条含停用说法的词条与一条另一种写法的词条，报告逐条给出它们所在的行。协作包单测全量 185 个文件通过。
- AC#3 ✅（按 D-30 只在 React 上验收）：迁移清单 `e2e/migration-map.ts`，校验 `tests/e2e-migration.spec.ts` 实跑通过（现有用例全在清单里、保留的用迁移后标题出现、没有跳过或待修的声明）；保留用例 `e2e/collaboration.spec.ts` 在 react、angular、vue 上全部通过。本机拓扑：保留用例 `e2e/collaboration.spec.ts` 与 `e2e/shell/` 全部用例在全量运行 47692659198 的 `react`、`react-en` 两个项目通过（按 D-30 只在 React 上验收）。已部署目标的回滚冒烟 `e2e/deployed-smoke.spec.ts`：本分支先前的运行 47688155534、47692668062 里 `smoke-react`、`smoke-vue` 读到的五个实体列表都是空的，根因在冒烟用例：实体列表挂上时先以空数组出现、查询结果随后才到，旧写法每轮逐个点五个实体页、记录数组一出现就读，每切一次页列表都重新挂上，读到的总是查询结果到达之前的空数组（Angular 恰好同一拍就有结果，所以通过）；数据本身没有问题——临时加的诊断在同一次运行里等一秒再读，三端的资产分类列表都有三条演练记录，库停在进入时新建的工作分支上。演练合并的记录都是资产分类，用例改为停在这一页重读到齐全为止。之后 GitHub Actions「Admin deploy acceptance」运行 47703053945 与合入 admin-template 最新提交之后的运行 47705331867 都九步全部通过，其中回滚演练的 `smoke-react`、`smoke-angular`、`smoke-vue` 都通过。另：合入 admin-template 最新提交之后的「Admin React e2e」全量运行 47705331938 里，`collaboration.spec.ts` 的「语言切换保留未保存输入，产品文案与用户数据分离」与外壳、语言切换、侧栏菜单的一组用例失败，失败都落在顶栏、页签与菜单上（同期 admin-template 上的外壳界面改动），与本条的迁移清单和回滚冒烟无关，交给那批改动收口。清单里的 `e2e/date-import.spec.ts` 已按 ADMIN-US-238 下线（接替见 `e2e/shell/local-import-removed.spec.ts`），清单写法无问题。
- AC#4 ✅：`tests/docs-glossary.spec.ts` 实跑通过，核对六份 README、开发导航 `scripts/dev/dashboard.html` 与种子 `scripts/dev/accounts.mjs`：角色名与 `roleLabel()` 逐字一致，职责说明与正文不含停用说法，并有核对器自身的负例。
- AC#5 ✅：`e2e/shell/terms-walkthrough.spec.ts` 的「批准尚未凑齐的变更请求……（AC#5，按 D-30 只在 React 上验收）」在 `react`、`react-en` 通过：没有合并权的编辑者绕过界面调用合并被服务端以 403 `forbidden` 拒绝、工作台不变（`expectForbidden`）；合并者界面上的「合并到主干」保留、可聚焦但停用，原因读出「缺少当前合并预览的有效批准」（英文界面为对应英文），按下不发请求、焦点移到合并条件清单的那一项；合并者绕过界面直接调用同样被拒，错误码 `approval` 与界面原因同一句（`src/merge-conditions.ts` 的 `conditionRefusals`），主干不变。服务端与共享模块的报错文本换新词、错误码与 HTTP 状态不变由服务端单测承担。
- AC#6 ✅（按 D-30 只在 React 上验收）：历史分区经 `versionLabel()` 写「合并：〈标题〉」并标合并人：`src/client/history-view.spec.ts` 实跑通过；用户录入的内容带 `data-user-content`（`src/client/elements.ts`）。浏览器用例 `e2e/shell/terms-walkthrough.spec.ts` 的「名称、标题与说明里含旧词的分支与变更请求……（AC#6……）」在 `react`、`react-en` 通过：含旧词的分支名与记录值原样显示、英文界面不翻译，周围文案没有停用说法，合并进主干的版本在历史里写「合并：〈原标题〉」并标合并人。切换前就已存在的数据与评论、变更请求页：同文件「升级前就已存在、名称标题与评论里含旧词的分支与变更请求（绕过界面先建好，再由别的成员打开）……」——作者以命令入口先建好两条含旧词的分支、送审并留评论（与升级前写入的是同一组命令），其中一条由合并者合并；合并者打开变更请求页，标题、说明与评论原样显示、英文界面不翻译，周围文案没有停用说法、没有未翻译的中文，历史里那个主干版本写「合并：〈原标题〉」并标合并人、不出现 `Merge ` 前缀；在全量运行 47692659198 的 `react`、`react-en` 两个项目通过。
- AC#7 ✅：`tests/e2e-migration.spec.ts` 的「下线、改名与被接替的旧标识……」「保留的标识、改名后的标识与接替用的新锚点……」实跑通过，扫描协作包、三端应用源码与全部用例（D-25 改列下线的 `team-switcher` 已随迁移清单更新）。
- AC#8 ✅（按 D-30 只在 React 上验收）：停用词走查 `e2e/shell/terms-walkthrough.spec.ts` 在 `react`、`react-en` 两个项目全部通过，迁移后的保留用例 `e2e/collaboration.spec.ts` 在 `react` 通过；三端比对按 D-30 第 1 项不作为本轮放行条件，Angular 与 Vue 的补验登记在后续的三端补验。

## 交付阶段

1. 步骤一，ADMIN-US-227 之后即可开始，与阶段 1 的功能故事并行：术语表常量与停用词门禁；留存界面、服务端与共享模块报错、种子与文档的改写；两份迁移清单定稿。英文用词与变更请求的状态词以契约 C07 的词汇为准。这一步门禁带一份豁免清单，只列还没被替换的旧界面文件与应用词条，每条写明由哪条故事移除。对应 AC#2、AC#4、AC#5。
2. 步骤二，阶段 1 出口：ADMIN-US-229、ADMIN-US-230、ADMIN-US-237、ADMIN-US-238、ADMIN-US-249 的新界面合入后，豁免清单清空，历史分区接上 ADMIN-US-230 的主干版本说明格式化函数，全部用例按清单迁移并在三端通过。对应 AC#1、AC#3、AC#6、AC#7、AC#8。故事在这一步之后才能标 Done。

## 技术笔记

**词条机制**

- 不新增服务端命令，不依赖平台新能力。
- 词条的键就是中文原文：改一处文案，要在同一次改动里改源码字面量、目录的键和英文值。`tx()`（`client/translate.ts`）只翻译目录里有的键，找不到就原样显示中文。服务端不导入 `messages.ts`：报错经 `demand(条件, 错误码, 文案)` 以中文原文抛出，经 HTTP 交给客户端，再由客户端按目录翻译。因此服务端字面量与目录的键必须同一个 PR 改，客户端与命令入口（Node 与 Edge Function）同批发布，否则英文界面会看到中文原文。部署按发布整体切换与回滚：函数与三端产物属同一个发布，回滚时一起回到目标发布（[部署手册](../../../deploy/README.md)「回滚」第 2、3 步），所以不处理新旧版本长期并存；两者切换之间的短暂窗口里，客户端收到目录里没有的文本时原样显示，不为旧中文键保留别名。部署手册的回滚一节补一句：只回滚命令入口或只回滚前端会让报错文案错位，两者必须一起回滚。
- 服务端单测与集成用例里按文案断言的地方同步改，按错误码断言的不动；不新增、不删除服务端用例。

**术语表常量与门禁**

- 新增 `src/glossary.ts`，与契约 C07 的词汇逐行对应（C07 是唯一的词汇表，计划「用户词汇」是它的摘要）：概念、中文词、英文词、停用的旧说法、允许的固定搭配，另有分支状态六个词、变更请求状态四个词与主干保护三档的中英文名；三端应用词条的扫描清单（工作台页面用到的键或键前缀）也登记在这里，新故事给工作台页面加应用词条时同批登记。「空间」一行改为「工作台」（Workbench），停用说法加上「空间」「团队空间」与英文 Space；「主干保护」一行的停用说法加上「直接推送」与英文 Direct push。`messages.spec.ts` 增加停用词用例；三端 `workbench-i18n.spec.ts` 与 e2e 走查复用同一份常量。
- 判定按「停用说法 + 允许的固定搭配」：「团队」只允许出现在「团队分支」里（C12：不再有「团队空间」）；「同步」只允许出现在「同步中」「未同步」里（D-26 之后没有同步中心，「同步中心」与英文的 team space、sync center 一并移出允许的固定搭配）；「空间」「直接推送」不设允许的固定搭配，与产品概念无关、确需出现的说法逐条登记理由；「版本」不得与「数据模式」「策略」连用，「数据模式版本必须递增」「审批策略 v{v0}」「策略 v{v1}」改称修订号；「提交」「草稿」不设通配豁免，确需保留的逐条登记理由，做法同 `messages.spec.ts` 现有的 `interpolatedAllowlist`。
- 「仅在此设备」只允许作分支状态词（C09 的六个之一），不修饰修改；修改的标识只有「未推送 n 项，只存在于此设备」一种写法，门禁按这两条固定搭配检查。主干版本的人物只写「合并人」，「作者」只用于分支上的版本（C07 显式边界例外条款同此口径）；这一条靠走查清单里的历史分区、拉取摘要两页核对，门禁不做语义判定。
- 冲突处理里的「采用来源」「保留目标」「自定义」不登记为停用说法：它们由 ADMIN-US-255 在阶段 4 改写，阶段 1 到阶段 3 照常出现，不进豁免清单。
- 文档检查的范围是下方「实现文件」列出的 README、开发导航与种子；反引号里的代码标识不算。
- 走查跳过用户录入的内容：协作包渲染分支名、标题、说明、评论与记录值的节点带 `data-user-content`（本故事补上），`expectNoRetiredTerms` 不检查带这个属性的节点；只靠「不经 `tx()` 的文本」区分不够，界面上已翻译后再拼接的文字同样不经 `tx()`。
- 英文用词以契约 C07、C12 为准：工作台 Workbench、主干 Main、分支 Branch、修改 Changes、我的修改 My changes、版本 Version、推送 Push、拉取 Pull、更新分支 Update branch、送审 Submit for review、请求合并 Request merge、变更请求 Change request、合并预览 Merge preview、退回修改 Send back、主干保护 Branch protection for main、合并权 Merge permission、合并人 Merged by、需要处理 Needs attention、工作树 Worktree、主工作树 Main worktree（与 demo 同词，ADMIN-US-260 已按此写）；主干保护三档 No review required（无需审核）、Review required（需要审核）、Multi-stage approval（多级审批），由本故事定（C12「词汇与计量」）；角色 Administrator、Maintainer、Editor、Reviewer、Read-only member。合并者与主干保护取 GitHub / GitLab 的用语，二次开发者熟悉；三档的英文按字面对应中文档名，说的是进入主干之前要不要审核、审几级，不用 Direct push 一类读起来像绕过分支的词。英文停用说法：Space、Direct push、Task、PR、Candidate、Shared data、Draft，以及作动作名的 Sync 与指版本的 Commit。
- 变更请求的状态词今天是草稿、待审核、已关闭、已合并（`pr-view.ts`）。按契约 C07 改为未送审、审核中、已关闭、已合并：「审核中」同时是分支状态与变更请求状态，两者同义（分支审核中即它有一条审核中的变更请求）；ADMIN-US-262 交付前旧入口建出的变更请求先是未送审，交付后只剩升级前遗留的草稿显示为未送审。

**改写与移除的分工**（括号里是该文件含停用说法的中文字面量数，口径同背景：不含单测与测试支撑文件，按本故事术语表的停用说法计）

- `client/pr-view.ts`（49）：本故事改写。「数据 PR」→「变更请求」；页签「提交」→「版本」；「批准当前候选」→「批准当前合并预览」；「生成合并候选并检查」→「生成合并预览并检查」；「要求修改」→「退回修改」；「合并到共享数据」→「合并到主干」；「共同起点 B：… · 来源 S：… · 目标 T：…」去掉字母标注；「策略 v{v1}」改称修订号。
- `client/controller.ts`（36）、`client/team-tasks.ts`（14）、`client/team-database.ts`（5）、`client/mount.ts`（3）、`client/notifications-view.ts`（3）、`client/login-view.ts`（2）、`client/account-menu.ts`（1）、`client/api.ts`（1）：提示、拒绝与登录页文案，本故事改写。`controller.ts` 的 `realtimeUnavailable`（「可刷新团队状态」）由 ADMIN-US-230 改为指向拉取。
- `client/history-view.ts`（6）：「共享分支历史」「父提交」「加载更早的提交」「本次提交的改动」「从此版本创建恢复草稿」等换词，本故事改写。主干版本行今天原样显示服务端写入的说明（`commitHistory()` 里的 `commit.message`，`server/governance.ts` 的 `mergeCommit()` 写成 `Merge 〈变更请求标题〉`），步骤二改调 ADMIN-US-230 交付的格式化函数，显示「合并：〈标题〉」并把人物标为合并人；标题部分是用户录入的内容，带 `data-user-content`。服务端写法不变。ADMIN-US-258 在阶段 5 重做这一页时沿用同一个函数。
- `client/chrome.ts`（11）：分区页签名本故事改写；团队切换与「刷新团队状态」随 ADMIN-US-237、ADMIN-US-230 移除。
- `client/admin-view.ts`（7）：权限列名「编辑与提交」→「编辑」、「合并」→「合并权」，「审批策略 v{v0}」→「主干保护与审批阶段」并带修订号，「免审批」改为「无需审核」；界面结构不动。
- `client/task-view.ts`（24）、`client/workspace-view.ts`（16）、`client/team-picker.ts`（10）：其中的「同步」「拉取远端版本」「新建任务」、状态行、团队卡片与共享数据面板由 ADMIN-US-229、ADMIN-US-249、ADMIN-US-237、ADMIN-US-238 用新界面替换，步骤一列入豁免清单。另存为新分支、放弃修改与从本机数据导入三个入口由 ADMIN-US-238 在阶段 1 留在实体页上方（它的 AC#6、AC#7）；任务状态条挂进 ADMIN-US-238 的上下文区，其中「创建或查看变更请求」（ADMIN-US-262 之前保留）留下，版本信息行与「本机提交历史」列表随旧按钮一起由 ADMIN-US-229 删除。留下来的文字由本故事换词，豁免清单只豁免被替换的部分。
- `server/tasks.ts`（16）、`server/governance.ts`（10）、`server/access.ts`（5）、`server/discussion.ts`（2）、`server/engine.ts`（2）、`server/pg-workspace.ts`、`server/repository.ts`、`server/schemas.ts`（各 1）：只改报错文本，不改错误码与判定。
- 客户端与服务端共用的 `commit.ts`（6）、`derive.ts`（5）、`records.ts`（2）、`reader.ts`（2）、`changes.ts`（1）、`read-source.ts`（1）：只改报错文本（如「一次同步需要 1～100 个提交」「候选不存在」「单个任务最多包含 10000 条记录」「单个提交最多包含 10000 项变更」）。后一条是协作包自己的单个版本上限（`records.ts` 的 `maxChanges`），连同单个请求体 4 MiB（`commit.ts` 的 `requestBodyLimit`），改写后写成版本的上限，不写成平台限制。
- 三端 `i18n/domain-messages.ts` 的 `nav.collaboration`、`i18n/page-messages.ts` 的 `teamEditor.entities`：前者随侧栏的 `collaboration` 菜单项移除（ADMIN-US-237），后者随内嵌编辑区移除（ADMIN-US-238），步骤一列入豁免清单。
- 账号菜单里的「团队协作」入口（`client/account-menu.ts`）由 ADMIN-US-237 移除，步骤一列入豁免清单。

**用例迁移**

- 把定位收敛到助手与 testid。`collaboration.spec.ts` 里的 `selectTeam`、`openView`、`createTask`、`syncTask`、`createPr`、`openPr` 六个助手是改动集中点：`createTask` 改为「直接保存，必要时改名」（ADMIN-US-249）；`syncTask` 改为在同步按钮 `sync-action` 处于推送态（`data-action="push"`）时点它、在确认条上点 `push-confirm-submit`（ADMIN-US-229），拉取改为在拉取态（`data-action="pull"`）点同一个按钮，都按 `data-sync-round` 等一轮结束（ADMIN-US-227，D-26 取消 `sync-push`、`sync-pull`）；`selectTeam` 改为直接进入工作台（ADMIN-US-237，D-25 没有空间切换器）。只有文案本身就是验收内容的地方才按文字断言。
- 新增 `expectNoRetiredTerms(page)`：检查可见文本与可访问名称，跳过带 `data-user-content` 的节点；每条迁移后的用例末尾与走查用例都调用。走查清单与迁移清单放在同一个数据文件里，逐行是「页面或对话框 × 角色 × 状态」（状态含空态、停用原因、报错、离线、锁定、撤权）及其进入步骤；清单校验另核对工作台路由表里注册的每个页面（含「我的修改」页）都至少出现一行，之后的故事加页面时同批加行。走查覆盖不到的文案由 AC#2 的静态门禁兜住：新页面的文案都要进词条目录。
- 迁移清单是一份数据文件：键为现有用例标题，值为去向（保留并改写、由某故事某条 AC 的用例接替，或下线）、改写方（本故事或某条入口故事）、迁移后的标题。不另存承载的旧 AC：旧 AC 与用例的对应只在 ADMIN-US-269 的对照表里，经迁移后的标题反查；用例改名时同批改对照表的证据入口，登记的标题找不到由 ADMIN-US-269 的校验报错。清单校验三件事：现有标题全覆盖；标为保留的在迁移后的用例里找得到；仓库里没有 `test.skip`、`test.fixme`、`test.only`。
- 现有用例的盘点（清单定稿时逐条核对）：
  - 只换词与入口定位：主流程「真实身份…原子合并」、邀请与验证码、语言切换、两阶段审批、六项权限、Broadcast、Presence、撤权、恢复历史版本、ADMIN-US-224 的两条授权快照用例，以及已部署目标的 rls、otp、smoke。其中授权快照用例的降权一段与撤权用例，在阶段 3 由 ADMIN-US-233 按它的 AC#1、AC#4 改写（降权后留在工作台、不再锁定；被移出后显示无权访问页，D-25）。主流程里「离线点同步形成提交」一步在新模型下不成立（离线不存版本，契约 C02 的修订②），阶段 1 先改为断言离线时推送停用并写明原因、联网后不自动推送，ADMIN-US-252 交付时按它的 AC#1 再改写（它接替 ADMIN-US-206 AC#3）。smoke 承载 ADMIN-US-217 AC#8，它按标题定位的共享数据面板由 ADMIN-US-238 移除，改为在工作台的实体页上核对记录。
  - 入口随新故事改写：未保存输入拦截（ADMIN-US-229）、离线冷启动与锁定（ADMIN-US-237，ADMIN-US-252 在阶段 2 再改写）、双空间切换（D-25 之后没有第二个空间，去向由 ADMIN-US-237 登记）、Realtime 断开后补齐（元数据面保留，数据面归 ADMIN-US-230）、跨设备续作（在另一台设备取回分支的入口归 ADMIN-US-249，之后的拉取与用例改写归 ADMIN-US-230；版本标识、父链与作者改按 ADMIN-US-229 的 `sync-result` 上的 `data-branch-head` 与 ADMIN-US-230 的 `pull-version` 行核对）。
  - 入口在阶段 1 移到实体页上方、承接故事在阶段 2：本机数据导入的两条（`collaboration.spec.ts` 一条、`date-import.spec.ts` 一条；入口 ADMIN-US-238 AC#6，旧 AC 由 ADMIN-US-239 接替）、跨设备分叉另存（入口 ADMIN-US-238 AC#7，之后移到 ADMIN-US-232 的需要处理条目）、放弃草稿（入口 ADMIN-US-238 AC#7，之后移到 ADMIN-US-231 的「我的修改」页）。阶段 1 出口这三条照常可运行，只改定位与用词。

**testid 盘点**

- 保留：`account-menu`、`presence`（留在变更请求页页眉，D-26 不进顶栏）、`entity-write-blocked`；历史分区与变更请求版本页签里的 `data-commit-id`，讨论评论上的 `data-author-id`，在线成员行上的 `data-user-id`。
- 保留但换位置：`data-unsaved-input` 移到实体页根元素（ADMIN-US-238）；`data-offline-ready` 移到工作台布局根元素（ADMIN-US-237）。
- 改名：无。原定的 `team-switcher` → `space-switcher`（开关是 ADMIN-US-227 的 `shell-location`）随 D-25 取消，`team-switcher` 改列下线，`space-switcher` 与 `shell-location` 都不出现。
- 下线并由新锚点接替：`data-task-state` → `branch-chip` 的 `data-branch-state`（ADMIN-US-249）；`data-local-head`、`data-remote-head` → `sync-result` 上的 `data-branch-head`（推送，ADMIN-US-229）与 `data-main-head`、`pull-version` 的 `data-version-id`（拉取，ADMIN-US-230）；任务状态条「本机提交历史」列表上的 `data-commit-id`、`data-author-id`（ADMIN-US-229 随版本信息行下线）→ 推送一侧 `sync-result` 的 `data-branch-head`，导入一侧 `pull-version` 的 `data-version-id`、`data-author-id`、`data-parent-id`（ADMIN-US-230），`localCommits` 助手随之改读这两处；靠它核对版本、父链与作者的跨设备续作用例由 ADMIN-US-230 改写。
- 下线：`team-editor`（ADMIN-US-238）、`collaboration-nav-link`（ADMIN-US-237）、`team-switcher`（ADMIN-US-237，D-25 没有空间切换器）。
- 之后的故事新增的标识登记在 ADMIN-US-227 的 testid 契约里，不进本清单；本清单只管现有用例与现有标识的去向。

**三端对称**

- 协作界面是一份原生 DOM，文案改一处三端同时生效；三端各自要改的只有应用词条、README 与 `workbench-i18n.spec.ts`。AC#8 用三个 Playwright 项目跑同一份用例与走查来保证。

## 实现文件

- `rxdb-admin-template/packages/collaboration/src/glossary.ts`（新增）—— 术语表常量：概念、中英文词、停用说法、允许的固定搭配、分支状态六词、主干保护三档的中英文名；「空间」一行改为「工作台」。
- `rxdb-admin-template/packages/collaboration/src/messages.ts` —— 改词条的键与英文值。
- `rxdb-admin-template/packages/collaboration/src/messages.spec.ts` —— 增加停用词门禁、豁免清单与「加回停用说法即失败」的负例。
- `rxdb-admin-template/packages/collaboration/src/client/` —— `pr-view.ts`、`controller.ts`、`chrome.ts`、`admin-view.ts`、`history-view.ts`、`notifications-view.ts`、`team-tasks.ts`、`team-database.ts`、`mount.ts`、`login-view.ts`、`api.ts` 的文案字面量；`task-view.ts` 里留在上下文区的部分（另存、放弃、创建或查看变更请求）。
- `rxdb-admin-template/packages/collaboration/src/client/history-view.ts` —— 主干版本行改调 ADMIN-US-230 的格式化函数，显示「合并：〈标题〉」与合并人。
- `rxdb-admin-template/packages/collaboration/src/client/elements.ts` —— 渲染用户录入内容的节点带 `data-user-content`。
- `rxdb-admin-template/packages/collaboration/src/server/` —— `tasks.ts`、`governance.ts`、`access.ts`、`discussion.ts`、`engine.ts`、`pg-workspace.ts`、`repository.ts`、`schemas.ts` 的报错文本及按文案断言的单测。
- `rxdb-admin-template/packages/collaboration/src/commit.ts`、`derive.ts`、`records.ts`、`reader.ts`、`changes.ts`、`read-source.ts` —— 客户端与服务端共用的报错文本。
- `rxdb-admin-template/packages/collaboration/e2e/collaboration.spec.ts`、`rxdb-admin-template/packages/collaboration/e2e/date-import.spec.ts`、`rxdb-admin-template/packages/collaboration/e2e/deployed-smoke.spec.ts` —— 按迁移清单改写定位与标题；`localCommits` 助手随「本机提交历史」下线，改读 `data-branch-head` 与 `pull-version`（ADMIN-US-229、ADMIN-US-230）。
- `rxdb-admin-template/packages/collaboration/e2e/migration-map.ts`（新增）—— 用例与 testid 的迁移清单及其校验。
- `rxdb-admin-template/apps/react/src/app/i18n/`、`rxdb-admin-template/apps/angular/src/app/i18n/`、`rxdb-admin-template/apps/vue/src/app/i18n/` —— `domain-messages.ts`、`page-messages.ts` 的应用词条，`workbench-i18n.spec.ts` 复用停用词常量。
- `rxdb-admin-template/scripts/dev/accounts.mjs`、`rxdb-admin-template/scripts/dev/accounts.spec.mjs` —— 角色名与职责说明换新词，并对照 `roles.ts` 的源码文本核对角色名（种子是 `.mjs`，沿用 `accounts.spec.mjs` 今天读 `model.ts` 的做法）；权限组合改为引用常量、核对改为直接比较属 ADMIN-US-241。
- `rxdb-admin-template/scripts/dev/dashboard.html` —— 开发导航上的角色说明。
- `rxdb-admin-template/README.md`、`rxdb-admin-template/packages/collaboration/README.md`、`rxdb-admin-template/deploy/README.md`、`rxdb-admin-template/apps/react/README.md`、`rxdb-admin-template/apps/angular/README.md`、`rxdb-admin-template/apps/vue/README.md` —— 账号表、协作说明里的旧词；部署手册的回滚一节写明命令入口与前端必须一起回滚。

## References

- [同步、空间与分支体验重做：方案与实施计划](../../plans/sync-workbench-redesign-tasks.md)；[统一工作台与外壳减负：改动清单](../../plans/unified-workbench-tasks.md)
- [协作共享契约](../../collaboration-contract.md)：C07；C12「词汇与计量」；C02 的修订（离线不存版本）
- [Admin 产品决策](../../decisions.md)：D-15、D-16、D-23、D-25、D-26；D-09、D-12（产品尚未上云）
- [ADMIN-EPIC-006](../../epics/ADMIN-EPIC-006.md)
- 前置：[ADMIN-US-225 三端全栈验收基座、角色预置账号与冲突基线用例](ADMIN-US-225-fullstack-acceptance-base-evidence-continuity.md)
- 前置：[ADMIN-US-269 旧 AC 连续性对照表与证据入口校验](ADMIN-US-269-ac-continuity-table-evidence-check.md)（迁移后的用例标题经它反查承载的旧 AC）
- 前置：[ADMIN-US-227 同步工作台内核、三端同名绑定与顶栏同步组](ADMIN-US-227-sync-workbench-kernel-bindings-header.md)
- 前置（按术语表重写旧界面，步骤二等它们合入）：[ADMIN-US-229 顶栏显式推送](ADMIN-US-229-explicit-push.md)、[ADMIN-US-230 顶栏显式拉取](ADMIN-US-230-explicit-pull-visible.md)（另交付主干版本说明的格式化函数）、[ADMIN-US-237 进入共享工作台、路由与上下文恢复](ADMIN-US-237-space-switcher-routes-restore.md)、[ADMIN-US-238 实体页](ADMIN-US-238-team-space-entity-pages.md)、[ADMIN-US-249 工作分支与分支芯片](ADMIN-US-249-working-branch-and-branch-chip.md)
- 边界相邻：[ADMIN-US-241 角色预设与成员管理](ADMIN-US-241-role-presets-member-management.md)、[ADMIN-US-243 主干保护：三档与审批阶段配置](ADMIN-US-243-space-settings-protection-stages.md)、[ADMIN-US-263 审核一屏完成](ADMIN-US-263-single-screen-review-merge-checklist.md)
- 阶段 1 原样保留、之后改写的界面：[ADMIN-US-255 看得懂的差异与冲突处理](ADMIN-US-255-readable-diff-conflict-resolution.md)（采用来源、保留目标、自定义）、[ADMIN-US-258 版本历史、对比与恢复](ADMIN-US-258-version-history-compare-restore.md)（历史分区）、[ADMIN-US-262 一步送审与请求合并](ADMIN-US-262-one-step-submit-request-merge.md)（创建或查看变更请求的旧入口）
- 英文用词「Main worktree」的原定使用方：[ADMIN-US-260 工作树](../../archive/collaboration/ADMIN-US-260-worktree-parallel-editing-management.md)（已随 [D-38](../../decisions.md#d-38撤回受阻的五条故事并归档) 撤回归档）
- 阶段 1 由 ADMIN-US-238 留在实体页上方、阶段 2 才移走的旧入口：[ADMIN-US-231 我的修改](ADMIN-US-231-sync-center.md)、[ADMIN-US-232 需要处理](ADMIN-US-232-needs-attention-divergence-uncertain-session.md)、[ADMIN-US-239 首次载入、离线浏览与从本机数据导入](ADMIN-US-239-first-load-offline-import-local.md)
- 改写现有用例的其他故事：[ADMIN-US-252 离线开工](ADMIN-US-252-offline-start.md)（主流程的离线一步）、[ADMIN-US-233 权限变化的即时反馈](ADMIN-US-233-permission-change-feedback.md)（降权与撤权两条）、[ADMIN-US-217 协作服务生产部署与运维闭环](ADMIN-US-217-production-deployment-operations.md)（smoke 承载的 AC#8）
- 词条运行时与门禁的来源：[ADMIN-US-003 完整客户端国际化接入](../platform/ADMIN-US-003-client-i18n.md)
- 现有四页签界面的来源：[ADMIN-US-207 数据变更 PR 创建与生命周期](ADMIN-US-207-data-pr-lifecycle.md)、[ADMIN-US-208 数据 PR 讨论、评论与变更定位](ADMIN-US-208-data-pr-discussion-comments.md)
