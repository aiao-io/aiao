---
id: ADMIN-US-255
title: 看得懂的差异与冲突处理
status: Done
priority: High
epic: ADMIN-EPIC-008
created: 2026-11-29
updated: 2026-12-05
tags: [admin, diff, conflict, collaboration]
dependsOn: [ADMIN-US-210, ADMIN-US-211, ADMIN-US-225, ADMIN-US-226]
capabilities: []
---

# 用户故事：看得懂的差异与冲突处理

## 作为/我想要/以便

**作为** 处理冲突的分支所有者或合并者，以及查看改动的审核者
**我想要** 用记录名称和字段标签看差异，用和实体表单同类的控件选结果
**以便** 不认识记录标识、不会写 JSON，也能看懂改了什么、把冲突处理完

## 背景

- **D-25、D-26 改写（2026-12-01）**：同步中心改为「我的修改」页（D-26 第 5 项，[ADMIN-US-231](ADMIN-US-231-sync-center.md)），它的修改页签展开字段改前→改后时复用本故事的差异表与取值写法，推送前的确认（[ADMIN-US-229](ADMIN-US-229-explicit-push.md)）同样用它；无需审核时一键「合并到主干」遇到同字段冲突整笔拒绝、指向更新分支（C12），冲突在更新分支时用本故事的面板处理；「空间」读作工作台。冲突判定、面板与差异表本身不变，AC 不变。依据 [D-25](../../decisions.md#d-25废除空间统一进共享工作台取消直接推送以压缩合并进入主干)、[D-26](../../decisions.md#d-26外壳减负顶栏只留全局入口分支进底部状态栏推送与拉取合成一个按钮修改独立成页)、[C12](../../collaboration-contract.md#c12统一工作台主干写入与压缩合并)，处置见[改动清单](../../plans/unified-workbench-tasks.md)。
- 交付阶段：阶段 4，顺序与出口见[计划](../../plans/sync-workbench-redesign-tasks.md#分阶段交付)；归属 [ADMIN-EPIC-008](../../epics/ADMIN-EPIC-008.md)。与 [ADMIN-US-256](ADMIN-US-256-update-branch-local-or-unreviewed.md) 同批交付，[ADMIN-US-263](ADMIN-US-263-single-screen-review-merge-checklist.md) 以本故事为前置。
- 现状（冲突）：冲突只在变更请求「数据变更」页签的「三方合并预览」里处理（协作包 `rxdb-admin-template/packages/collaboration/src/`，本节路径同此前缀；`client/pr-view.ts` 的 `previewControls()`）。每处冲突的标题是「冲突：记录标识 / 字段名」，三个值经 `client/elements.ts` 的 `valueText()` 原样或以 JSON 显示，上方一行「共同起点 B · 来源 S · 目标 T」带版本短标识（[ADMIN-US-228](ADMIN-US-228-terminology-switch-e2e-migration.md) 在阶段 1 去掉字母，短标识仍在）。处理方式是一个下拉（待处理、采用来源、保留目标、自定义）加一个「自定义结果（JSON 值）」文本框，由 `client/resolution-input.ts` 的 `readResolution()` 用 `JSON.parse` 解析。没有批量选择；一方删除、另一方修改同一条记录时，卡片上的取值是整行 JSON。只有审核权的人看不到这块，已生成合并预览时只在「检查」页签看到未处理冲突的数量。
- 现状（差异）：差异表（`client/diff-table.ts` 的 `diffTable()`、`changeTable()`）已用记录标题与字段标签，但按记录标识排序、不按实体分组，不分页，记录标识挂在悬停提示里。系统字段没有标签也没有被过滤：`schema.ts` 的 `EntityModel.field()` 不含系统字段，`client/labels.ts` 的 `fieldText()` 回退成 `updatedAt`、`updatedBy`，每条被修改的记录都多出这两行。`client/records-view.ts` 的 `cellText()` 只认 JSON 布尔，本机库（sqlite-wasm）存成 0 与 1 的布尔原样显示成数字；枚举与数值格式不处理；关联的对方记录不在同一份内容里时显示记录标识。检查结果写成「记录标识 / 字段名：原因」（`pr-view.ts` 的 `checks()`）。
- 现状（选择的保留）：选择靠控件上的 `data-form-key` 存进 `sessionStorage`（`client/form-drafts.ts`），键里含分支头与主干头；任一变化后旧选择不再带出，没有任何提示。
- 为什么变：阶段 4 起冲突处理不只出现在变更请求里。更新分支（ADMIN-US-256）、合并后搬迁未推送修改（[ADMIN-US-235](ADMIN-US-235-after-merge-local-landing.md)）都要逐项选择；差异同时出现在推送确认条（[ADMIN-US-229](ADMIN-US-229-explicit-push.md)）、「我的修改」页（[ADMIN-US-231](ADMIN-US-231-sync-center.md)）、变更请求、历史页与分支页。它们共用一份差异表与一个冲突处理面板，由本故事交付。冲突的判定仍是两端共用的 `records.ts` 的 `mergeRecords()`，服务端不改（[D-14～D-24](../../decisions.md#d-14单一数据通道) 中的 D-20；[共享契约的下一版规则](../../collaboration-contract.md#下一版规则)中 C07 对同字段冲突的定义、C04 保持不变的部分）。
- 承接的旧验收：ADMIN-US-211 AC#3、AC#7（界面呈现）；ADMIN-US-210 AC#1（呈现方式）。旧故事保持 Done 留档，本故事交付时在对应旧 AC 旁注明接替关系。规则本身不变：谁能改值、未处理前阻塞批准与合并、选择只是本机草稿并须经服务端验证（[ADMIN-US-211](ADMIN-US-211-three-way-conflict-preview.md)）；检查的内容与阻塞（[ADMIN-US-210](ADMIN-US-210-diff-checks.md) AC#2～AC#8）。[ADMIN-US-225](ADMIN-US-225-fullstack-acceptance-base-evidence-continuity.md) 建立的非零冲突合并用例继续承载 ADMIN-US-211 AC#3，本故事只改它的定位。

## 范围边界

### In Scope

- 统一的差异表：按实体分组（实体显示名与条数），一条记录一组，标明新增、修改或删除；字段用字段标签；只列有变化的业务字段，系统字段不算修改；顶部给出新增、修改、删除的条数；超过 500 条记录时分页
- 取值的显示规则：空值、某一方不存在、布尔、日期与日期时间、数值格式、枚举、关联记录显示对方的记录标题、成员显示名称；差异表与冲突面板用同一套
- 冲突处理面板：每处冲突并排显示共同起点、分支一侧、主干一侧三个值；三种处理（用我的、用主干的、手动填写）；显示已处理与总数；全部处理后才能确认
- 手动填写：按字段类型给控件并即时校验，原因写在控件旁
- 批量：「其余全部用我的」「其余全部用主干的」，只填未处理的，之后仍可逐项改
- 整条记录的冲突（一方删除而另一方修改、双方各自新建了同一条记录）：整条二选一，写明关联记录受到的影响
- 选择草稿：刷新后仍在；分支或主干变化后提示，并逐项重新确认
- 检查不通过的定位：记录标题、字段标签加原因，可跳到差异表里的那一行
- 只读呈现：只有审核权的成员看得到冲突与各项选择，没有任何改值入口
- 接入现有界面：变更请求的改动、冲突与检查，历史页的版本改动；并作为同一个组件供 ADMIN-US-229、231、253、254、256、257、258 使用（「我的修改」页修改页签的字段改前→改后由 231 复用；ADMIN-US-235 条目上的逐项选择经 ADMIN-US-256 接入）

### Out of Scope

- 合并规则、冲突位置与服务端命令：不变。不做自动裁决，不提供「以后都用我的」之类的记忆
- 更新分支的流程、重放与接替（[ADMIN-US-256](ADMIN-US-256-update-branch-local-or-unreviewed.md)、[ADMIN-US-257](ADMIN-US-257-succeed-reviewed-branch-with-trace.md)）；本故事交付面板，ADMIN-US-256 是变更请求之外第一个使用它的地方
- 在改动上直接评论、评论定位的呈现、提及多选（[ADMIN-US-263](ADMIN-US-263-single-screen-review-merge-checklist.md)）；本故事不动发表评论的表单与评论锚点
- 审核一屏布局与合并条件清单（ADMIN-US-263）；送审时自动生成合并预览（[ADMIN-US-262](ADMIN-US-262-one-step-submit-request-merge.md)）。阶段 4 的变更请求仍是现有布局，生成合并预览仍是单独的一步
- 「覆盖了主干的更新」等标注（ADMIN-US-257）；本故事只给差异表留出行级标注位
- 提交了手动填写取值的人不能批准这份合并预览（契约 C05 修订第 ① 项的第四类）：判定、服务端拒绝与批准入口上的原因由 [ADMIN-US-254](ADMIN-US-254-team-branches-transfer.md) 交付，「批准并合并」与「还能批准的成员」由 ADMIN-US-263 接上；本故事只在面板的手动填写处留出说明位，词条随 254 启用
- 整条记录冲突的手动填写：界面不提供；保留记录后到实体页继续编辑
- 导出差异、按字段搜索：不在本轮
- 数组、键值、JSON、二进制字段：数据模式清单本就不允许它们进入工作台（`schema.ts` 的 `supportedValueTypes`；含这类字段的实体由 ADMIN-US-246 的启动期校验拦下）

## 验收标准

| #   | 前置条件                                                                                                                                                                                           | 操作                                                                                                                                                                                            | 预期结果                                                                                                                                                                                                                                                                                                                                                                                            | 状态 |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 一条变更请求的合并预览含 3 个实体的改动，新增、修改、删除都有；其中一条修改只动了 1 个业务字段；另一条变更请求含 600 条新增                                                                        | 分别打开两者的改动                                                                                                                                                                              | 按实体分组，组标题是实体显示名与条数；每条记录以记录标题呈现并标明新增、修改或删除；字段用字段标签。只动 1 个业务字段的那条只列这 1 个字段，修改时间与修改人不算改动。顶部写明新增、修改、删除各几条，与各组之和相等。600 条的那份每页 500 条，写明当前范围与总数，条数按全部计。表内不出现记录标识、字段的内部名（如 purchasePrice）与 JSON                                                        | ✅   |
| 2   | 资产、分类、维护记录的一组改动，覆盖文本、数字、日期、关联记录、清空字段与删除记录；另在组件层用协作包的项目与里程碑夹具，以及一份带枚举选项文字与货币格式字段的清单，覆盖布尔、枚举与带格式的数字 | 查看差异表，再查看同一批字段在冲突面板里的三个值                                                                                                                                                | 空值显示「—」，某一方没有这条记录时显示「（不存在）」；布尔显示「是」或「否」，本机存成 0 与 1 时也一样；只记日期的字段只显示年月日；其余日期时间与货币、百分比、评分、时长格式的数字，写法与平台实体表格对同一字段的显示相同；枚举有选项文字时显示选项文字，没有时显示枚举值；关联字段显示对方的记录标题，对方已不存在时显示「（已删除的记录）」，不显示标识。同一个值在差异表与冲突面板里写法相同 | ✅   |
| 3   | 我是分支所有者；合并预览有 4 处字段冲突，字段分别是文本、有范围的数字、日期、关联记录                                                                                                              | 打开冲突处理；第 1 处选「用我的」；第 2 处选「手动填写」，先填一个超出范围的数再改成合法的数；第 3 处手动选一个日期；第 4 处手动选另一条记录                                                    | 每处冲突写明记录标题与字段标签，并排显示共同起点、我的、主干的三个值。手动填写的控件随字段类型变化：文本框、数字框、日期选择、按标题检索的记录选择。超出范围时控件旁写明原因，确认入口停用并指向这一处。4 处都处理后才能确认；确认后合并预览里这 4 个字段的值等于所选与所填。全程不需要输入 JSON                                                                                                    | ✅   |
| 4   | 合并预览有 12 处冲突，我已逐项处理 2 处                                                                                                                                                            | 点「其余全部用主干的」；再把其中 1 处改成「用我的」；确认                                                                                                                                       | 两个批量按钮上写明将填的处数（其余 10 处）；点击后只填上未处理的 10 处，已处理的 2 处不变；面板写明 12 处都已处理；改过的那 1 处以最后一次选择为准；确认后的结果与逐项选择相同。对同一份冲突改点「其余全部用我的」时，同样只填未处理的                                                                                                                                                              | ✅   |
| 5   | 分别有：我删除了一条分类，主干改了它的名称；主干删除了一条资产，我改了它，且有 2 条维护记录关联到它；双方各自新建了标识相同的一条记录                                                              | 打开冲突处理，逐一查看并选择                                                                                                                                                                    | 三种都以整条记录呈现，不拆成字段：写明哪一方删除、哪一方改了哪些字段（字段标签与改前、改后的值）。选项只有两个：保留记录或删除记录；双方新建时是用我的整条或用主干的整条。没有手动填写。会删掉那条资产的选项旁写明仍有 2 条维护记录关联到它并列出标题。选择后可以确认                                                                                                                               | ✅   |
| 6   | 变更请求的合并预览有 6 处冲突，已处理 3 处，其中 1 处是手动填写；尚未确认                                                                                                                          | 刷新页面后重新打开；随后主干又前进一个版本，其中 1 处已处理冲突的主干值变了，再次打开；处理完全部 6 处后点确认，同时注入主干再前进一个版本、使其中 1 处不再冲突；最后换另一个账号登录同一浏览器 | 刷新后 3 处选择与所填的值都在。主干变化后面板顶部写明分支或主干已变化：三个值都没变的 2 处保留原选择并标「待重新确认」，主干值变了的那 1 处清空；逐项确认或重选之前不能确认，确认入口写明还差几处。确认被服务端以冲突位置已变化拒绝时，面板不关闭，写明主干刚有新版本，不再冲突的那处移除，其余选择保留并按同一规则标「待重新确认」，所填的值不丢。另一个账号看不到这些选择                         | ✅   |
| 7   | 确认选择后生成的合并预览检查不通过：手动填写的名称与另一条记录重复；一条维护记录关联的资产已被删除                                                                                                 | 查看检查结果并点其中一条                                                                                                                                                                        | 每条写成记录标题、字段标签加原因，原因是业务语言（名称必须唯一、关联记录不存在）。点击后差异表定位并高亮那条记录的那个字段。每条写明下一步：检查项落在某处冲突的选择上时（如那处手动填写的名称），可重新打开冲突处理并定位到那一处；否则写明到实体页修改、推送后重新生成合并预览。不出现记录标识与字段的内部名。检查未通过时批准与合并保持停用                                                      | ✅   |
| 8   | 变更请求甲有 2 处冲突，作者尚未处理；变更请求乙有 3 处冲突，作者已全部处理（1 处手动填写）并生成了合并预览。一名只有审核权的审核者；一名与这两条分支无关的编辑者；一名有合并权、不是作者的合并者   | 审核者分别查看甲、乙的冲突；审核者与编辑者各自绕过界面，以有效会话对甲直接发送冲突选择；合并者打开甲的冲突处理                                                                                  | 审核者在甲、乙里都看得到每处冲突的三个值；甲的每处写明尚未处理，乙的每处写明选了什么，手动填写的显示所填的值。两处都没有选择、手动填写与批量入口，并写明分支所有者与有合并权的成员可以处理。两次直接调用都被服务端拒绝，甲的合并预览与变更请求不变。合并者可以处理，面板上分支一侧写作「分支的」而不是「我的」                                                                                      | ✅   |
| 9   | 三端（Angular / React / Vue），界面语言中文与英文各一遍                                                                                                                                            | 运行同一份真实冲突用例：字段冲突、整条记录冲突、手动填写、批量、刷新后恢复；其中一遍只用键盘完成全部选择                                                                                        | 三端的呈现、选择结果与生成的合并预览一致；只用键盘可以完成，读屏读出记录标题、字段标签、三个值与当前选择；没有未翻译的文字                                                                                                                                                                                                                                                                          | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据（步骤一、步骤二都已实现，三端用例已在全栈入口三端运行通过（react/angular/vue，中文与英文各一遍））：交付时按 AC 编号补测试文件与复验命令，三端各有同层证据。AC#8 里两次绕过界面的直接调用在真栈（Supabase 加命令入口）上断言，组件层或单测通过不算。

- AC#1 ✅：`packages/collaboration/src/client/diff-table.spec.ts`「差异表（ADMIN-US-255 AC#1）」（按实体分组与条数、系统字段不算修改、顶部条数、表内无标识与内部名、技术详情展开才写标识、同名加序号、500 条分页与同键停页）与「提交变更表」；浏览器用例 `e2e/shell/diff-table.spec.ts` 的「差异表（AC#1、AC#2）」「超过 500 条记录时分页（AC#1）」，已三端运行通过（react/angular/vue，中文与英文各一遍）。
- AC#2 ✅：组件层 `src/client/records-view.spec.ts`「取值的显示规则（ADMIN-US-255 AC#2）」：空值、0/1 布尔、只记日期、日期时间与货币、百分比、评分、时长按 `@aiao/rxdb-model` 的 `formatEntityFieldValue()`（协作包加为依赖，V5 观测能加载）、枚举选项文字与枚举值、关联标题与「（已删除的记录）」；浏览器部分同上「差异表（AC#1、AC#2）」（文本、数字、日期、关联、清空、删除）。同一套写法供冲突面板复用（步骤二）。
- AC#7 ✅：`src/client/pr-view.spec.ts`「检查不通过的定位（ADMIN-US-255 AC#7）」；`diff-table.spec.ts`「检查定位：……」与「检查定位到没有改动的记录……」；浏览器用例 `diff-table.spec.ts`「检查不通过的定位（AC#7）」已三端运行通过（react/angular/vue，中文与英文各一遍）。「重新处理这处冲突」随步骤二的面板接上。浏览器用例 `e2e/shell/diff-table.spec.ts` 的「差异表（AC#1、AC#2）」已三端运行通过（react/angular/vue，中文与英文各一遍）。

- AC#3 ✅：纯逻辑 `src/client/conflict-plan.spec.ts`（冲突分类与顺序、批量、进度与确认停用、草稿比对、与平台表单 `validateEntityFieldValue()` 的对照）；控件与取值 `src/client/resolution-input.spec.ts`（按字段类型的控件、控件原文与落库形态互换、与合并预览检查同一套 `valueRule()` / `checkMessage()` 的即时校验、`readResolution()` 不再解析 JSON）；面板 `src/client/conflict-view.spec.ts`「冲突处理面板：三值对比」「手动填写的控件与即时校验」（项目与里程碑夹具覆盖文本、数字、整数、枚举、日期时间、布尔与可为空的关联）；接入 `src/client/pr-view.spec.ts`「三方合并预览的冲突处理面板（ADMIN-US-255 步骤二）」；浏览器用例 `e2e/shell/conflict-resolution.spec.ts`「字段冲突（AC#3）」已写，三端运行通过（react/angular/vue，中文与英文各一遍）。
- AC#4 ✅：`conflict-plan.spec.ts`「批量、进度与是否可确认」（含先批量再改一处与逐项选择的合并结果相同）；`conflict-view.spec.ts`「进度与批量（AC#4）」；浏览器用例「批量（AC#4）」已写（两份各 12 处，分别验「其余全部用主干的」「其余全部用我的」），三端运行通过（react/angular/vue，中文与英文各一遍）。
- AC#5 ✅：`conflict-plan.spec.ts`「冲突分类与呈现顺序」（分支删除、主干删除、双方新建与实体不一致、改了的业务字段、关联影响至多 5 条）；`conflict-view.spec.ts`「整条记录的冲突（AC#5）」；浏览器用例「整条记录的冲突（AC#5）」已写，三端运行通过（react/angular/vue，中文与英文各一遍）。
- AC#6 ✅：`conflict-plan.spec.ts`「选择草稿与重新确认（AC#6）」（键是 用户 × 工作台 × 场景、坏值清掉、退出删除该用户的草稿）；`conflict-view.spec.ts`「选择草稿与重新确认（AC#6）」（刷新后恢复、变化后待重新确认、stale 后移除不再冲突的那处且所填的值不丢）；`pr-view.spec.ts` 的 stale 不关闭面板、重绘交新内容；浏览器用例「选择草稿与重新确认（AC#6）」已写（刷新、主干前进、扣下实时通知后注入主干前进使确认被拒、换账号），三端运行通过（react/angular/vue，中文与英文各一遍）。
- AC#7（步骤二补充）✅：检查项落在当前合并预览某处冲突的选择上时，出路写「重新处理这处冲突」，能改值的人有 `diff-check-conflict` 打开面板并定位到那一处（`pr-view.spec.ts`「检查项落在某处冲突的选择上」）。；浏览器用例 `e2e/shell/conflict-resolution.spec.ts`「检查落在冲突选择上（AC#7）」（手填与另一条分类重名的名称，确认后检查不通过，检查项写明出路并有「重新处理这处冲突」，点它重新打开冲突处理、定位到那一处、手填值仍在，改成不重名后重新确认，检查全部通过）三端中英文都通过
- AC#8 ✅：只读呈现 `conflict-view.spec.ts`「只读呈现（AC#8）」与 `pr-view.spec.ts` 的审核者、合并者用例；浏览器用例「只读呈现与绕过（AC#8）」已写：审核者与无关编辑者以有效会话直接发 `candidate` 带冲突选择，经 `expectForbidden()` 在真栈上断言 403 与空间不变，三端运行通过（react/angular/vue，中文与英文各一遍）。
- AC#9 ✅：面板是协作包里的一份原生 DOM，三端共用；`conflict-view.spec.ts`「键盘与焦点」「对话框与英文界面」；浏览器用例全部带 `@bilingual`，「只用键盘完成全部选择（AC#9）」只用键盘选择、核对单选组的可访问名称与说明、英文界面无未翻译文字，三端运行通过（react/angular/vue，中文与英文各一遍）。

- 改动区的用户内容标记（为 ADMIN-US-257 AC#9 的英文扫描补）：变更请求页改动区里的记录显示名（冲突、检查与讨论的定位，`pr-view.ts` 的 `place()` 改为返回带 `data-user-content` 的节点）、「与更新前相比」里消失修改的记录与取值（`update-trace.ts`）、记录定位下拉的选项（`elements.ts` 的 `select()` 选项带 `user`）与改动行评论入口的无障碍名称（改用按钮内的读屏文字加 `aria-labelledby`，记录显示名标为用户内容）；模板里嵌节点用新的 `withParts()`。单测 `client/pr-view.spec.ts`「英文界面的改动区没有未翻译的文字」，浏览器层由 ADMIN-US-257 AC#9 的扫描在 CI「Admin React e2e」运行 47692858976 的 `react`、`react-en` 两个项目通过。

步骤二与技术笔记的出入：面板放在 `modal()` 对话框里，从「数据变更」的「处理冲突」（能改值的人）或「查看冲突」（只读）打开；面板的确认沿用「按所选重新生成合并预览」。「三方合并预览」分区对所有有查看权的成员渲染，`pr-preview` 标识只留给能管理变更请求的人（功能权限表的入口），只读时是 `pr-preview-readonly`。草稿键以 `admin-collaboration-form:conflicts:` 开头（「此设备上的数据」全部移除时一并清掉），在控制器锁定会话时（退出、会话失效、换账号）删除该用户的草稿。没有草稿的那几处取当前合并预览已有的选择；那份预览不是这一组三方版本时带出但标「待重新确认」。非必填文本没填写时要求填写或选「清空」（「请填写取值」）。记录选择是检索框加下拉，已选的那条总留在列表里。「提交手动填写的取值后不能批准」的说明位按技术笔记等 ADMIN-US-254。`FormDrafts` 的持久草稿机制不再有生产代码使用，移除要改 `mount.ts`，留待后续。旧词条「待处理」「采用来源」「保留目标」「自定义结果（JSON 值）」与旧版本行、旧分区说明已删；「冲突：{v0} / {v1}」「冲突处理」仍被 `e2e/shell/conflict-merge.spec.ts` 引用，随那份用例改写后再删。

步骤一与技术笔记的出入：检查定位到一条本身没有改动的记录（关联对方被删的维护记录）时，差异表照样列出它、标「未改动」、不计入条数，否则无处高亮；检查项的出路改写为「分支所有者到实体页修改、推送后重新生成合并预览」。「我的修改」页与推送确认的字段改前→改后仍用各自的写法（关联在那里没有可查的记录，换成本故事的写法会把存在的关联写成已删除），留给 ADMIN-US-231 接入查找函数时统一。

## 交付阶段

1. 步骤一，差异表与取值显示：按实体分组、系统字段过滤、分页与条数、取值规则、记录名称、检查定位。变更请求、历史页，以及 ADMIN-US-229 的推送确认条与 ADMIN-US-231「我的修改」页修改页签里的字段改前→改后随之得到新呈现。对应 AC#1、AC#2、AC#7。
2. 步骤二，冲突处理面板：三值对比、按类型的控件与校验、批量、整条记录的冲突、选择草稿与重新确认、只读呈现，替换变更请求里的冲突卡片。对应 AC#3～AC#6、AC#8。ADMIN-US-256 依赖这一步。

两步可以分开合入；AC#9 在每一步对已交付的 AC 都要成立，全部 AC 通过后故事才标 Done。

## 技术笔记

- 冲突选择草稿跟账号走（AC#6）：退出账号、会话失效与换账号时删除该用户在这个浏览器会话里的草稿，包括同步工作台先听到身份变化、直接释放控制器的那条路（`dispose({ lockTasks: true })`）；页面卸载的普通释放不删。
  未带前缀的路径相对协作包源码 `rxdb-admin-template/packages/collaboration/src/`；以 `packages/`、`apps/`、`rxdb-admin-template/` 开头的是仓库根路径。

- **不改的部分**。冲突怎么判定、冲突位置的键、服务端命令都不动：`records.ts` 的 `mergeRecords()`、`model.ts` 的 `Conflict` 与 `Resolution`（`{ key, choice: 'source' | 'target' | 'custom', value? }`）、`server/governance.ts` 的 `candidate` 命令与它的授权（`server/access.ts` 的 `managePr()`：有 edit 的变更请求作者或有 merge 的成员，AC#8 的负例落在这里；阶段 4 分支还不能移交，作者就是分支所有者，ADMIN-US-254 交付后按所有者判定由它改）。不新增服务端命令与迁移，不依赖平台新能力。
- **差异表**（`client/diff-table.ts`）。`diffTable()` 与 `changeTable()` 共用一个按实体分组的渲染：分组与实体顺序沿用 `client/records-view.ts` 的 `readOnlyRecords()`（按数据模式清单的顺序），组内按记录标题排序。每条记录一组行，`data-record-id` 保留给用例与跳转；今天写在 `title` 属性里的记录标识移进默认折叠的技术详情。系统字段用 `schema.ts` 的 `systemFieldOf()` 过滤，只剩系统字段有变化的记录不列出（ADMIN-US-210 AC#1「不把未变化字段算作修改」）。分页是渲染层的切片，每页 500 条记录，统计条数按全部；`changeTable()` 的表头可传入由 ADMIN-US-229 完成（ADMIN-US-231 沿用），本故事沿用。另加一个可选的行级标注回调（按记录与字段返回标注文字），供 ADMIN-US-257 使用，本故事不产生任何标注。
- **记录名称**。`records-view.ts` 的 `titleOf()` 在实体没有标题字段时回退到记录标识：改为实体显示名加该记录第一个非空业务字段的值；标识只进技术详情。同一实体里标题相同的几条记录各自成组，组标题后按标识排序加序号（「报价（2）」），技术详情里可查标识。已被一方删除的记录取仍存在的那一侧的内容算标题，两侧都不存在时取共同起点一侧的。
- **取值显示**（`records-view.ts` 的 `cellText()`、`client/labels.ts` 的 `displayValue()`）。今天 `cellText()` 只把 JSON 布尔显示成是与否，其余原样，只记日期的字段取日期部分。补四件事：布尔按落库形态解读（`checks.ts` 已有的 `decodeBoolean()`，0 与 1 也显示成「是」「否」）；只记日期的字段仍取 ISO 文本的日期部分（`labels.ts` 的 `isDateOnly()`、`datePart()`，不经时区换算，避免负时区显示成前一天），其余日期时间与带格式的数字交给下一条的平台规则；枚举显示清单里该选项的显示文字（字段描述 `descriptor.options` 里按枚举值索引的 `label`，平台表单 `EntityFormController` 的只读显示同样这样取），没有时显示枚举值本身；关联字段在调用方给的内容里找不到对方时，由调用方提供的查找函数再找一次（变更请求读主干内容，更新分支读本机库），仍找不到显示「（已删除的记录）」。`updatedBy` 这类成员字段进技术详情时用 `client/format.ts` 的 `personName()`。
- **数值与日期时间的格式规则以平台为准**。`packages/rxdb-model/src/entity-value.utils.ts` 的 `formatEntityFieldValue(type, value, format)` 按 `descriptor.format` 处理货币、百分比、评分、时长与日期显示模式，平台实体表格的列（`entity-table/columns/column-utils.ts`）与表单的只读显示用的就是它。只带上下界的 `number` 格式（资产样例的购入价、费用）它原样输出，所以 AC#2 的带格式数字用组件层的清单验收；日期时间用浏览器的本地格式（`toLocaleString()`），协作包照用，不另按界面语言换算。它只从 `@aiao/rxdb-model` 的主入口导出，不在无展示依赖的 `headless` 入口里，协作包今天也不依赖这个包。主入口能否在协作包的单测环境加载，由 ADMIN-US-226 随 V5 的补充观测确认（计划平台缺口表「formatEntityFieldValue 的无展示依赖入口」一行）：能，就把它加为依赖直接复用；加载不了时立缺口 20，请平台把这个函数加进 `headless` 入口，期间不在协作包里另写一份规则，带格式的数字与日期时间先按原值显示，AC#2 的这一项标有保留。
- **冲突处理面板**（新增 `client/conflict-view.ts` 与纯逻辑 `client/conflict-plan.ts`）。输入：数据模式清单、`mergeRecords()` 交出的 `Conflict[]`、冲突涉及的记录在三方的内容、两侧的称呼、已有的选择、草稿键、是否只读、按标识找记录标题的函数。输出：`Resolution[]`，以及确认与取消的回调。面板不自己判定冲突，也不发任何请求。用户词与 `choice` 的对应：用我的（或用分支的）是 `source`，用主干的是 `target`，手动填写是 `custom`。更新分支时来源是我的分支、目标是主干，与合并预览同一方向，所以两处的选择含义相同。操作者不是分支所有者时，分支一侧的称呼由调用方传「分支的」。今天那行带版本短标识的「共同起点 · 来源 · 目标」（ADMIN-US-228 在阶段 1 已去掉 B、S、T 字母）换成文字说明，标识进技术详情。
- **手动填写的控件**。按 `schema.ts` 的 `RecordField.descriptor` 选：`string`、`uuid` 用文本框；`number`、`integer` 用数字框（带格式里的最小值、最大值与步长）；`boolean` 用是与否；`date` 用日期或日期时间选择（`isDateOnly()`）；`enum` 用下拉（`descriptor.enum`）；单值关联（`RecordField.target` 有值）用记录选择，候选是分支与主干里该实体的记录，按标题检索，可为空的关联多一个「不关联」。可为空的字段另有「清空」。控件是协作包里的原生 DOM，不引入三端的表单组件（协作包不能依赖三个框架中的任何一个）。
- **手动填写的校验与取值**。校验用 `checks.ts` 里合并预览检查同一套取值规则（`valueRule()`：日期、布尔先解码，再交 `@aiao/rxdb` 的 `validateFieldValue()`；`valueRule()` 今天是模块内函数，改为导出），原因文案用同文件的 `checkMessage()`。因此面板放行的值，服务端的取值检查也放行；唯一与关联这类跨记录规则仍由合并预览的检查裁决（AC#7）。另加一份对照单测：对项目与里程碑夹具（`planning.testing.ts`，含文本、数字、整数、枚举、日期、布尔与关联）每个字段的一组样例值，面板的通过与否和平台表单的 `validateEntityFieldValue()`（`@aiao/rxdb-model`，开发依赖）一致。写进 `Resolution.value` 的是落库形态：日期写 ISO 时刻文本；布尔沿用这个字段在三方取值里的形态（数字或 JSON 布尔）；清空写 `null`。`client/resolution-input.ts` 的 `readResolution()` 改为从控件状态生成选择，`JSON.parse` 的分支与词条「JSON 格式错误」「自定义结果（JSON 值）」删除。
- **整条记录的冲突**。`Conflict.field === null`（键是 `记录标识/$record`）。由三方是否存在判定是哪一种：共同起点有、一侧没有，是那一侧删除；共同起点没有、两侧都有，是双方新建；实体不一致按双方新建处理。两个选项对应 `source` 与 `target`。服务端仍接受整行的 `custom` 与表示删除的 `null`（`records.ts` 的 `resolve()`），界面不提供。关联影响：在调用方给的内容里找单值关联指向这条记录的记录，列至多 5 条标题与总数。
- **批量**。只作用于还没有选择的冲突，不覆盖已有选择；整条记录的冲突也在其列。
- **选择与批准资格**（契约 C05 修订第 ① 项第四类）。只有手动填写（`custom`）会让提交人失去批准这份合并预览的资格：二选一只在主干与分支上已有的、各自经过作者与审核的取值之间取舍，手动填写是没有第二个人看过的新内容。所以「用我的（用分支的）」「用主干的」、两个批量按钮与整条记录冲突的二选一都只产生 `source` 或 `target`，不影响资格。提交人按合并预览记下的生成人判定（`CandidateSummary.actorId`），判定函数与服务端拒绝属 [ADMIN-US-254](ADMIN-US-254-team-branches-transfer.md)。254 交付后，操作者持有 review 时，面板在「手动填写」旁与确认处写明「提交手动填写的取值后，你不能批准这份合并预览」；254 交付之前不显示这句，避免说明与服务端行为不一致。
- **选择草稿**。今天的保留靠 `client/mount.ts` 在协作页根元素上监听 `input` 与 `change`（`FormDrafts.remember`）；`elements.ts` 的 `modal()` 把对话框挂到 `document.body`，面板放进对话框后收不到这些事件，所以面板自己读写草稿。存储仍用 `sessionStorage`：刷新保留，关闭标签页即清。不放 `localStorage`：手动填写的是业务值，本机记录（`client/task-ledger.ts`）不存任何记录取值的约定不破。键是 用户 × 工作台 × 场景（变更请求标识或分支标识）；值里记每处冲突的键、三个值的规范化文本（`records.ts` 的 `canonical()`）与选择。重开时逐项比对三个值：都相同就带出，其中三方版本有过变化的标「待重新确认」；有不同就丢弃这一处。取消只关闭面板、不清除草稿：草稿不是数据，不进撤销栈、不改 ↑N，ADMIN-US-256 的「取消后零变化」指数据与计数；确认成功、或这个场景已没有冲突时清除。退出账号时删除该用户的草稿。重新确认只在客户端把关：服务端按位置应用选择，只有选择指向的位置已不再冲突时才以 `stale`（冲突位置已变化）拒绝；变更请求的修订号此间变了（分支再次推送、别人先生成了合并预览）同样是 `stale`。面板收到 `stale` 后不关闭，重读三方内容并走同一条重新确认的路（AC#6）；生成出来的合并预览不可变，审核者批准的是它的结果。
- **检查定位**。`pr-view.ts` 的 `checks()` 用 `titleOf()` 与 `fieldText()` 渲染 `Check.recordId` 与 `Check.field`，每条是一个按钮，点击后切到改动并滚到对应的记录与字段行；检查项的记录与字段等于当前合并预览里某个选择的位置（键 `记录/字段`）时，另给「重新处理这处冲突」，打开面板并定位到它，只对能改值的人显示；`recordPicker()` 的选项去掉拼在名称后面的标识。
- **只读呈现**。今天 `changes()` 只对能管理变更请求的人渲染 `previewControls()`。改为所有有查看权的成员都渲染面板，无权改值时传只读。冲突与三方取值和可管理者看到的同源：`previewControls()` 今天就在本机用分支起点、分支头与当前主干算 `mergeRecords(B, S, T, [])`，只读时照算；每处冲突的选择取当前合并预览的 `resolutions`（位置、选择与手动填写的值），按位置配对，没有配对的写「尚未处理」。ADMIN-US-262 交付后自动生成的合并预览可能带未处理的 `conflicts`，同样按位置配对呈现。
- **接入点**。`pr-view.ts` 的 `previewControls()`（冲突卡片换成面板；面板的「确认」就是阶段 1 改名后的「生成合并预览并检查」：没有冲突时直接可用，有冲突时全部处理后才可用，与 ADMIN-US-211 AC#5「全部冲突已处理才请求生成」一致）、`sourceChanges()` 与 `candidateContent()`（差异表）、`checks()`、`recordPicker()`；`client/history-view.ts` 调用的 `changeTable()` 自动得到新呈现；ADMIN-US-229 的确认条与 ADMIN-US-231「我的修改」页修改页签展开的字段改前→改后用的是同一个 `changeTable()`。`valueText()` 此后只剩评论锚点一处使用（`anchoredVersion()`），由 ADMIN-US-257 换成本故事的取值写法。旧的冲突处理词条（「采用来源」「保留目标」「自定义」等）随面板替换，不再被引用的从 `messages.ts` 移除。
- **三端对称**。差异表与面板是协作包里的一份原生 DOM，三端不各写一份；对话框用 `elements.ts` 的 `modal()`。停用的入口用 `aria-disabled` 加原因（ADMIN-US-227、ADMIN-US-232 给 `elements.ts` 的 `button()` 补的保留焦点写法），不用原生 `disabled`。testid：差异表 `diff-table`、`diff-entity`（带 `data-entity`）、`diff-record`（带 `data-record-id`、`data-change-kind`）、`diff-field`（带 `data-field`，被检查定位时带 `data-highlighted`）、`diff-page`；检查结果 `diff-check`（带 `data-record-id`、`data-field`）；面板 `conflict-panel`、`conflict-item`（带 `data-conflict-key`，`data-conflict-state` 取 `open`、`resolved`、`recheck`）、`conflict-use-source`、`conflict-use-target`、`conflict-custom`、`conflict-custom-input`、`conflict-rest-source`、`conflict-rest-target`、`conflict-progress`、`conflict-confirm`；登记进 ADMIN-US-227 的契约。文案进 `messages.ts` 的词条目录。
- **用例**。浏览器层在工作台里只有资产、分类、维护记录三个实体（`rxdb-admin-template/schema/collaboration-schema.json`；planning 由 ADMIN-US-246 在阶段 7 接入），没有布尔与枚举字段，数字只有上下界格式；这几类在组件层验收（AC#2）：布尔、枚举与整数用 `planning.testing.ts` 的夹具（它的枚举「阶段」没有选项文字，覆盖「显示枚举值」一支），选项文字与货币格式用单测里另造的一份清单，不改共用的夹具。ADMIN-US-225 的非零冲突合并用例改定位、不删除；新用例放它建立的 `rxdb-admin-template/packages/collaboration/e2e/shell/`。

## 实现文件

- `rxdb-admin-template/packages/collaboration/src/client/diff-table.ts` —— 按实体分组、过滤系统字段、分页、统计条数、行级标注回调；记录标识移出悬停提示
- `rxdb-admin-template/packages/collaboration/src/client/records-view.ts` —— `cellText()` 补布尔、日期时间、枚举、数值格式与关联查找；`titleOf()` 不再回退到记录标识
- `rxdb-admin-template/packages/collaboration/src/client/labels.ts` —— `displayValue()` 的取值显示规则：落库形态的布尔、日期时间、枚举选项文字
- `rxdb-admin-template/packages/collaboration/src/client/conflict-view.ts`（新增）—— 冲突处理面板的原生 DOM：三值对比、三种处理、批量、整条记录的冲突、只读呈现
- `rxdb-admin-template/packages/collaboration/src/client/conflict-plan.ts`（新增）—— 纯逻辑：冲突分类、选择与草稿的比对、关联影响、是否可确认
- `rxdb-admin-template/packages/collaboration/src/client/resolution-input.ts` —— `readResolution()` 改为由控件状态生成选择，删除 JSON 解析
- `rxdb-admin-template/packages/collaboration/src/client/pr-view.ts` —— `previewControls()` 换成面板；`checks()`、`recordPicker()` 去掉标识；只读成员也能看到冲突
- `rxdb-admin-template/packages/collaboration/src/client/history-view.ts` —— 版本改动沿用新的差异表，核对分组后的布局
- `rxdb-admin-template/packages/collaboration/src/client/form-drafts.ts` —— 冲突选择不再经这里保留，相关的键与用例移走
- `rxdb-admin-template/packages/collaboration/src/checks.ts` —— 导出取值规则 `valueRule()`，供面板的即时校验使用
- `rxdb-admin-template/packages/collaboration/src/messages.ts` —— 面板、差异表与检查定位的词条；移除旧的冲突处理词条
- `rxdb-admin-template/packages/collaboration/src/client/diff-table.spec.ts`（新增）—— 分组、系统字段、分页、条数
- `rxdb-admin-template/packages/collaboration/src/client/records-view.spec.ts` —— 各类型取值的显示，含 0 与 1 的布尔
- `rxdb-admin-template/packages/collaboration/src/client/conflict-view.spec.ts`（新增）—— 用项目与里程碑夹具覆盖各类型控件、校验、批量、整条记录冲突与只读
- `rxdb-admin-template/packages/collaboration/src/client/conflict-plan.spec.ts`（新增）—— 草稿比对与重新确认、与平台表单校验的对照
- `rxdb-admin-template/packages/collaboration/src/client/resolution-input.spec.ts` —— 改为按控件状态的用例
- `rxdb-admin-template/packages/collaboration/src/client/pr-view.spec.ts` —— 冲突处理、检查定位与只读呈现的用例改到新面板
- `rxdb-admin-template/packages/collaboration/e2e/shell/conflict-resolution.spec.ts`（新增）—— 三端同一份真实冲突用例；目录由 ADMIN-US-225 建立

## References

- [同步、空间与分支体验重做：方案与实施计划](../../plans/sync-workbench-redesign-tasks.md)
- [协作共享契约](../../collaboration-contract.md#下一版规则)：C04（冲突选择与合并预览，保持不变的部分）、C07（同字段冲突的定义）
- [决策 D-14～D-24](../../decisions.md#d-14单一数据通道)：D-20；[D-25](../../decisions.md#d-25废除空间统一进共享工作台取消直接推送以压缩合并进入主干)、[D-26](../../decisions.md#d-26外壳减负顶栏只留全局入口分支进底部状态栏推送与拉取合成一个按钮修改独立成页)；[统一工作台改动清单](../../plans/unified-workbench-tasks.md)
- [ADMIN-EPIC-008](../../epics/ADMIN-EPIC-008.md)
- 前置：[ADMIN-US-210 数据差异展示与合并前检查](ADMIN-US-210-diff-checks.md)
- 前置：[ADMIN-US-211 三方冲突检测与合并预览](ADMIN-US-211-three-way-conflict-preview.md)
- 前置：[ADMIN-US-225 三端全栈验收基座、角色预置账号与旧验收证据连续性](ADMIN-US-225-fullstack-acceptance-base-evidence-continuity.md)（非零冲突合并用例）
- 同批：[ADMIN-US-256 更新分支：把主干新版本并进仅在此设备或未送审的分支](ADMIN-US-256-update-branch-local-or-unreviewed.md)
- 使用本故事的差异表：[ADMIN-US-229 推送](ADMIN-US-229-explicit-push.md)、[ADMIN-US-231「我的修改」页](ADMIN-US-231-sync-center.md)、[ADMIN-US-253 分支管理：列表、改名、归档、恢复与删除](ADMIN-US-253-branch-management.md)、[ADMIN-US-254 团队分支：看见同事在改什么，并能移交](ADMIN-US-254-team-branches-transfer.md)、[ADMIN-US-258 版本历史、对比与恢复](ADMIN-US-258-version-history-compare-restore.md)
- 使用本故事的冲突面板与行级标注位：[ADMIN-US-257 接替已送审的分支并留痕](ADMIN-US-257-succeed-reviewed-branch-with-trace.md)（审核中的分支更新时用面板，审核界面用行级标注）；[ADMIN-US-235 合并之后的本机落地](ADMIN-US-235-after-merge-local-landing.md) 的搬不动条目经 ADMIN-US-256 用面板逐项选择
- 在本故事之上：[ADMIN-US-262 一步送审与请求合并](ADMIN-US-262-one-step-submit-request-merge.md)、[ADMIN-US-263 审核一屏完成：合并条件清单、批准并合并与自动合并](ADMIN-US-263-single-screen-review-merge-checklist.md)
- 相关：[ADMIN-US-227 同步工作台内核、三端同名绑定与顶栏同步组](ADMIN-US-227-sync-workbench-kernel-bindings-header.md)（testid 契约）、[ADMIN-US-228 术语一次切换与协作用例迁移](ADMIN-US-228-terminology-switch-e2e-migration.md)（冲突处理旧词在阶段 1～3 保留、由本故事改写）、[ADMIN-US-232 需要处理：分叉、结果不确定与会话过期](ADMIN-US-232-needs-attention-divergence-uncertain-session.md)（停用原因的写法）
- 验证：[ADMIN-US-226 阶段 0 技术验证与平台缺口立项](ADMIN-US-226-tech-validation-platform-gap-stories.md)（V5 的补充观测、缺口 20：`formatEntityFieldValue` 能否在协作包加载）
- 相关旧故事：[ADMIN-US-208 数据 PR 讨论、评论与变更定位](ADMIN-US-208-data-pr-discussion-comments.md)（评论锚点不在本故事）
