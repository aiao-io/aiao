---
id: US-105
title: rx-model 表单字段错误提示与保存失败归因（三端对称）
status: Backlog
priority: High
epic: epic-004-future-features
created: 2026-11-16
updated: 2026-12-24
tags: [framework, rx-model, tri-framework, form, validation, accessibility]
---

# 用户故事：rx-model 表单字段错误提示与保存失败归因（三端对称）

## 作为/我想要/以便

**作为** 使用 rx-model 实体表单新增、编辑数据的用户  
**我想要** 在出错属性旁看到能理解、能指导修正的提示，并能快速定位所有未解决的问题  
**以便** 保留已经填写的内容，改对后继续保存，无需理解数据库错误或反复猜测哪个属性有问题。

## 具体症状与现状依据

用户反馈：在管理模板的 `/entities/assets/Asset` 页面新增同名资产，提示包含
`sqlite-wasm execute() failed for SQL`、完整 INSERT 语句与
`UNIQUE constraint failed: assets$asset.name`，没有在「名称」属性旁提示重复。

以下结论来自源码与现有测试核对，没有运行测试；标「推断」的还没有用例证明。

**已经具备的能力**

- 字段旁提示：三端 `EntityForm` 都有 `fieldErrors` 输入，错误写在控件下方，控件带 `aria-invalid` 与 `aria-describedby`。
- 改一个字段只重验这个字段：三端都调用
  [`revalidateFormField`](../../../packages/rx-model/src/entity-form/form-validation.ts#L49)，其他字段的错误保留。
- 单字段唯一冲突能说出属性名：
  [`formatEntitySaveError`](../../../packages/rx-model/src/entity-detail/save-error.ts#L25) 按
  [`AiaoRxUniqueViolationError`](../../../packages/rx/src/AiaoRxError.ts#L368) 的 `field` 取显示名，三端共用。
- 迟到的保存结果不进新会话：
  [`EntityDetailController.save`](../../../packages/rx-model/src/entity-detail/headless.ts#L201) 用会话计数作废旧结果。

**还缺的能力**

- 保存错误只出现在对话框底部的错误区，不在字段旁，也不标记控件。
- 除单字段唯一冲突、分支不符和记录已删除外，其余保存错误都把 `error.message` 原文拼给用户，SQL 与物理表名会露出来。
- 联合唯一、条件唯一和关系外键唯一在引擎里已归一到全部字段（含带关联草稿的批量写入），表单还没有用上：联合唯一仍显示数据库原文。
- 没有失焦校验、错误摘要和提交失败后的定位。
- 已展示的校验错误由三端各存一份 `formErrors`，取消、换记录时不清；某字段解析失败时会把其他字段的错误盖掉。

[US-104](US-104-validation-feedback.md) 交付的是对话框错误区，把字段级提示移出了范围；
本故事承接新增能力，不把旧故事的验收当成本故事的证据。

**归属**：公共能力属于 `rx-model` 与 `rx-model-{angular,react,vue}`。
资产页面仅用于复现与端到端验收，不在该页面硬编码同名资产提示。

## 范围边界

### In Scope

- 三端 `EntityForm` 的字段错误展示，以及 `EntityDetail` 新增、编辑流程的错误归因、摘要与定位。
- 已有必填、类型、格式、范围等校验错误，与保存时返回的可识别存储约束错误采用同一展示规则。
- 单字段唯一冲突与可可靠归因的多字段约束；字段归属必须以结构化错误和当前实体元数据为依据。
- SQLite WASM 与 PGlite 唯一冲突的实际写入验收；其他来源能否归因须按证据声明，不扩大支持范围。
- 无法归因到可编辑属性的错误使用表单级提示，保留供开发者定位问题的原始错误。
- 错误出现时机、修改后的状态更新、失败保留输入、重试、取消与迟到结果隔离。
- 三端交互、公共错误语义与对外接口一致；提示支持现有国际化能力与键盘、读屏操作。

### Out of Scope

- 新增资产名称的业务规则，或改变数据库唯一性、大小写、空白、空值等既有判定语义。
- 保存前异步查重、自动改名、静默覆盖记录、弱化存储层约束。
- 重写校验规则、字段解析规则、整个表单库或全部适配器错误体系。
- 表格单元格编辑、批量导入、查询失败、全站通知系统及新的日志平台。
- 未经真实验收宣称所有适配器、所有远端服务都能定位约束涉及的属性。

## 建议交互方案

### 字段旁提示与表单摘要

| 场景                                   | 展示位置                              | 推荐文案与交互                                                                                         |
| -------------------------------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| 新建资产名称重复                       | 「名称」输入框下方                    | 「名称已存在，请使用其他名称。」；输入框标记错误，提交失败后定位该字段                                 |
| 必填未填                               | 对应输入框下方                        | 「名称 是必填项」；使用当前属性显示名称                                                                |
| 字段值不符合已有规则                   | 对应控件下方                          | 说明当前规则及可行修正，例如「采购价格不能小于 0。」；不新增业务校验                                   |
| 多个属性分别出错                       | 每个属性下方 + 表单内容起始位置的摘要 | 「有 3 项需要修改」；按表单顺序列出可点击的属性与原因                                                  |
| 联合唯一或其他已知多字段约束           | 相关属性附近 + 一条去重的摘要         | 「名称和分类的组合已存在，请调整其中一项。」；不误报为两个属性分别不唯一                               |
| 错误只涉及隐藏、只读或当前不可编辑属性 | 表单摘要                              | 给出可执行说明；不把焦点移到无法编辑的控件，也不为解决错误暴露隐藏属性                                 |
| 已知权限或连接问题                     | 表单级提示                            | 说明原因及下一步，例如「没有在 tenant:b 保存的权限，请联系管理员。」或「连接中断，请恢复连接后重试。」 |
| 无法确认原因                           | 表单级提示                            | 「保存失败，请重试；若仍失败，请联系管理员。已填写内容已保留。」；不直接拼接未知异常原文               |

字段下方是主要修正入口；摘要用于导航和无法落到字段的问题。
单字段错误不额外堆叠一条包含同样长文的全局通知；同一约束在摘要中只计一次。
提示不只依赖颜色，错误文字与控件之间有可被辅助技术识别的关联。

### 错误出现与消失

- 首次打开表单时不展示尚未触发的校验错误。字段首次失焦后，或用户提交后，展示已有校验规则发现的问题。
- 提交失败时主动揭示错误：单字段错误定位该字段；多项错误将焦点移到摘要，摘要可导航至对应控件。
  属性位于尚未展开的分组或页签时先展开或切换，再滚动和聚焦；无法编辑时停留在摘要。
- 编辑有错误的字段时，按原规则重新校验；已解决的本地错误清除，仍未解决的错误继续展示。
  修改无关字段不能清掉其他属性的错误。
- 修改被存储层拒绝的字段或其约束依赖字段后，将这条旧保存错误移除并等待再次保存确认；
  不把“已修改”展示成“唯一性已通过”。修改其他字段不影响该错误。
- 保存失败保留对话框、草稿和其他字段内容，允许修正后重试；取消、成功保存或切换记录后清理对应错误。
- 保存期间修改字段时，迟到结果不得给不同的新值挂上旧字段错误；关闭、换记录、重新打开后的表单
  不接收上一轮保存的错误或焦点操作。诊断仍保留原始失败。

## 验收标准

三端同义执行，不能用其中一端通过替代其他端。没有一条可以整条标 ✅；各条已满足的部分与缺口见「逐条现状」。

| #   | 前置条件                                                 | 操作                                                       | 预期结果                                                                                                                                 | 状态 |
| --- | -------------------------------------------------------- | ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 新增或编辑表单刚打开，用户尚未编辑或提交                 | 查看表单                                                   | 不出现未触发的校验错误，不因打开表单移动焦点到错误位置                                                                                   | ⚠️   |
| 2   | 必填属性为空，或输入违反该属性已有的类型、格式、范围规则 | 属性失焦或点击保存                                         | 原因显示在该控件下方，使用属性显示名称；提交发现无效时不执行保存且表单保持打开                                                           | ⚠️   |
| 3   | 已存在名称相同的资产，新增表单其余字段合法               | 输入同名并保存                                             | 实际写入被唯一约束拒绝；「名称」下显示「名称已存在，请使用其他名称。」并标记错误，不展示 SQL、物理表名、驱动前缀或调用栈；无重复记录写入 | ⚠️   |
| 4   | 编辑已保存资产，唯一字段未改变；另有一条名称不同的资产   | 先保存未改名记录，再将其改为另一条记录的名称并保存         | 不把自身误判为重复；真正冲突时在名称属性下提示，其他输入保留且原记录未被覆盖                                                             | ⚠️   |
| 5   | 两个及以上可编辑属性存在独立校验错误                     | 点击保存，再用键盘操作摘要链接                             | 全部属性有内联提示；摘要按表单顺序列出错误并获得焦点；链接能展开相关分组或切换页签并滚动、聚焦对应控件                                   | ⚠️   |
| 6   | 联合唯一或既有结构化约束能可靠定位多个属性               | 提交违反约束的数据                                         | 提示说明属性间的组合关系；相关属性均能找到原因，摘要对同一约束只计一次，不误报每个属性各自不唯一                                         | ⬜   |
| 7   | 错误涉及隐藏、只读属性，或缺少可靠字段归属               | 保存被拒绝                                                 | 表单级展示可理解提示，不随意挂到其他字段，不把焦点移到不可编辑控件，不显示内部字段、SQL 或隐藏值                                         | ⬜   |
| 8   | 因权限、连接问题或未知异常保存失败                       | 查看提示并重试                                             | 已知原因给出相应行动建议，未知原因用受控通用文案；草稿保留且允许重试，原始异常可经开发者诊断入口获得                                     | ⚠️   |
| 9   | 多个属性已有校验或保存错误                               | 修改一个属性，再修改无关属性                               | 仅重新校验或清除受本次变更影响的错误；无关错误保留，摘要数量同步；字段被编辑不等于存储约束已经通过                                       | ⚠️   |
| 10  | 保存失败后全部字段仍在表单内                             | 修正错误并再次保存                                         | 原有输入保持；保存成功后按现有流程关闭或完成编辑，相关错误清除，结果只有一次成功写入                                                     | ⚠️   |
| 11  | 保存请求尚未完成                                         | 修改相关值，或取消、切换实体、重新打开表单后再收到旧失败   | 旧失败不标记不同的新值，也不修改新表单的错误、摘要和焦点；原始失败仍可诊断                                                               | ⚠️   |
| 12  | 错误已展示                                               | 取消后重新打开，或切换到另一条记录                         | 不残留上一次表单的字段错误、摘要、保存错误或计数                                                                                         | ⚠️   |
| 13  | 内联或摘要错误出现                                       | 仅用键盘和辅助技术读取并定位                               | 控件暴露无效状态并关联错误文本；读屏能获知提交失败，提示不只靠颜色；每次文字更新不抢走正在输入的焦点                                     | ⚠️   |
| 14  | 已显示错误，当前语言或属性显示名称变化                   | 切换语言或更新显示元数据                                   | 自有提示和摘要随当前语言与属性显示名称更新，错误归属与输入保留，不回显数据库原文                                                         | ⚠️   |
| 15  | 三端使用同一实体和同一组错误场景                         | 分别新增、编辑；宿主直接消费 EntityForm 并传入字段错误     | 三端错误归属、出现与清理规则、定位和公共接口同义；独立表单也能显示字段错误；已有提交、取消和校验事件保留其契约                           | ⚠️   |
| 16  | SQLite WASM 与 PGlite 分别使用真实实体和唯一约束         | 执行重复新增、重复改名，并覆盖合法预校验后才发生的并发撞名 | 两种后端均将实际写入拒绝转成相同字段提示；存储层约束仍是最终判定，不靠保存前查询或模拟异常证明后端支持                                   | ⚠️   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过。

### 逐条现状

| #   | 已满足的部分                                                                                                                                        | 缺口                                                                                                                                                                                                                                                |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | 打开时三端 `formErrors` 都为空；三端 `entity-detail.real.spec` 的「字段校验反馈贴近输入框」断言新建表单打开时没有 `aria-invalid`                    | 编辑表单与「打开时不移动焦点」没有断言                                                                                                                                                                                                              |
| 2   | 点保存先校验，不通过就不落库、对话框不关；原因在控件下方，用显示名                                                                                  | 三端都没有失焦处理。解析失败的输入被 `discardInput` 作废，再点保存会按上一个合法值保存成功（决定 1）。React 的长整数、JSON、数组等文本控件逐键解析，Angular 与 Vue 在 `change` 时解析；React 解析失败即恢复旧值，JSON、数组可能无法逐字输入（推断） |
| 3   | 真实 SQLite 上三端新增重名被拒，按显示名提示，输入保留（`workbench.spec.ts` 的「资产分类重名时保留输入」，三端各跑一遍）                            | 提示在底部错误区，不在「名称」下，不标记控件；文案是「请修改后重试」。带关联草稿的新增走批量写入，引擎已归一到属性，三端还没有用例                                                                                                                  |
| 4   | 改名撞上另一条记录时，两个适配器的仓储都归一到属性；原记录由唯一约束保护                                                                            | 提示位置同 AC 3；没有三端编辑表单的改名用例。保存前已把新值写进共享实例，被拒后取消也不还原（决定 7；列表与重新打开会看到没落库的名称，这一点是推断）                                                                                               |
| 5   | 所有字段的错误各自在控件下方；`validateForm` 按表单顺序产出                                                                                         | 没有摘要、定位与页签切换。`revalidateFormField` 把重验后仍出错的字段排到末尾，直接拿来做摘要会乱序。当前表单没有可折叠分组，只有详情页签需要切换                                                                                                    |
| 6   | CHECK 与区间排他的错误类已带约束名与涉及的列；唯一冲突的错误类带全部字段 `fields`，两个适配器的单条与批量写入都归一联合唯一、条件唯一与关系外键唯一 | `formatEntitySaveError` 不认联合唯一、CHECK 与区间排他                                                                                                                                                                                              |
| 7   | 不会挂到别的字段上                                                                                                                                  | 隐藏、只读字段的冲突与其他实体的冲突都显示数据库原文，`save-error.spec.ts` 还把这个行为写成了断言                                                                                                                                                   |
| 8   | 草稿保留，可以重试；原始异常在控制器快照的 `error` 里，三端另交给 `console.error` 或 Angular `ErrorHandler`                                         | 权限、连接与未知原因都显示原文，没有行动建议                                                                                                                                                                                                        |
| 9   | 改合法值只重验被改的字段                                                                                                                            | 改任意字段都会清掉保存错误；解析失败的结果只含本字段，三端直接用它覆盖 `formErrors`，其他字段的错误丢失                                                                                                                                             |
| 10  | 新增：`workbench.spec.ts` 同一用例覆盖改名后再保存成功、其他输入保留、对话框关闭                                                                    | 编辑后重试没有用例，也没有断言只写入一次                                                                                                                                                                                                            |
| 11  | 取消、换宿主数据、关闭重开、销毁之后，迟到的失败只抛给原调用方（`headless-lifecycle.spec.ts`）                                                      | 保存期间改任何字段都算换会话，改的是无关字段时用户也看不到这次失败                                                                                                                                                                                  |
| 12  | 对话框关闭即卸载，重新打开是新实例；React、Vue 换库时清空                                                                                           | 同一实例换记录或取消后，三端都不清 `formErrors`                                                                                                                                                                                                     |
| 13  | 控件有 `aria-invalid` 与 `aria-describedby`，错误文字有 `role="alert"`                                                                              | 没有摘要与失败后的焦点规则，没有键盘与 axe 用例                                                                                                                                                                                                     |
| 14  | 校验错误按当前语言与显示名重算；唯一冲突文案在渲染时计算                                                                                            | 未归因的错误仍是数据库原文。显示名随语言变化时 `setFields` 发 `reset`，详情控制器把它当成草稿变化：保存错误被清掉，进行中的保存也被作废。编辑保存失败后切语言还会重新读共享实例，触发 `setData`，取消基线变成没落库的值                             |
| 15  | `EntityForm.fieldErrors` 三端同名同义；校验、提交、取消事件一致                                                                                     | 独立表单自己校验出的错误只发事件，宿主不回传就不显示；同一字段多条错误只留最后一条；其余能力三端都还没有                                                                                                                                            |
| 16  | SQLite WASM：三端新增重名走真实写入（同 AC 3）。PGlite：`PGliteRepository.unique-violation.spec.ts` 在真实引擎上覆盖新增与改名                      | 改名与并发撞名没有三端用例；PGlite 没有接到表单                                                                                                                                                                                                     |

### 代码位置

每项注明它对应的 AC。

**公共层**

- [`validateForm`](../../../packages/rx-model/src/entity-form/form-validation.ts#L38)（form-validation.ts:38，AC 5）：按字段顺序校验，跳过只读与隐藏字段
- [`revalidateFormField`](../../../packages/rx-model/src/entity-form/form-validation.ts#L49)（form-validation.ts:49，AC 5、9）：只重验被改字段
- [`refreshFormValidationResult`](../../../packages/rx-model/src/entity-form/form-validation.ts#L72)（form-validation.ts:72，AC 14）：按当前语言与显示名重算文案
- [`setFields`](../../../packages/rx-model/src/entity-form/headless.ts#L226)（headless.ts:226，AC 14）：草稿保留，发 `reset`（`reason: 'fields'`）；字段变成只读或隐藏时丢弃它没通过解析的输入
- [`setField`](../../../packages/rx-model/src/entity-form/headless.ts#L274)（headless.ts:274，AC 9）：解析失败的结果只含本字段
- [`discardInput`](../../../packages/rx-model/src/entity-form/headless.ts#L361)（headless.ts:361，AC 2）：作废没通过解析的输入
- [`touchField`](../../../packages/rx-model/src/entity-form/headless.ts#L313)（headless.ts:313，AC 1、2、12）：失焦时揭示出错的字段，结果在快照的 `visibleErrors`
- [`submit`](../../../packages/rx-model/src/entity-form/headless.ts#L371)（headless.ts:371，AC 2、5）：不通过时揭示全部出错字段并发 `submitRejected`
- [`#onFormEvent`](../../../packages/rx-model/src/entity-detail/headless.ts#L283)（headless.ts:283，AC 9、11、14）：按下文的事件表区分换会话与改草稿
- [`focusIssues`](../../../packages/rx-model/src/entity-detail/headless.ts#L179)（headless.ts:179，AC 5、13）：提交失败后定位唯一出错的字段，或交给摘要
- [`setData`](../../../packages/rx-model/src/entity-form/headless.ts#L202)（headless.ts:202，AC 12、14）：内容相同时返回 `false`，否则重置表单并返回 `true`
- [`save`](../../../packages/rx-model/src/entity-detail/headless.ts#L201)（headless.ts:201，AC 8、10、11）：重入保护与迟到结果作废
- [`attributeEntitySaveFailure`](../../../packages/rx-model/src/entity-detail/save-failure.ts#L102)（save-failure.ts:102，AC 3、6～8）：把保存异常归到种类与字段
- [`saveFailureIssue`](../../../packages/rx-model/src/entity-detail/save-issue.ts#L92)（save-issue.ts:92，AC 3、6～8）：由归因生成受控文案与问题
- [`issueFocusField`](../../../packages/rx-model/src/entity-form/form-issues.ts#L63)（form-issues.ts:63，AC 5、13）：唯一出错的字段
- [`formatEntitySaveError`](../../../packages/rx-model/src/entity-detail/save-error.ts#L25)（save-error.ts:25，AC 3、6～8）：归因后返回同一份受控文案
- [`detail.uniqueFieldConflict`](../../../packages/rx-model/src/messages.ts#L9)（messages.ts:9，AC 3）：中文文案
- [`displayedFieldErrors`](../../../packages/rx-model/src/entity-form/form-issues.ts#L97)（form-issues.ts:97，AC 13、15）：每个字段要显示的错误，文案相同只留一条
- [`firstErrorField`](../../../packages/rx-model/src/entity-form/form-issues.ts#L117)（form-issues.ts:117，AC 2、15）：第一个出错又可编辑的字段
- [`trackFieldBlur`](../../../packages/rx-model/src/entity-form/form-focus.ts#L47)（form-focus.ts:47，AC 2）：判断离开字段，弹层与切窗口不算
- [`focusFormField`](../../../packages/rx-model/src/entity-form/form-focus.ts#L139)（form-focus.ts:139，AC 2、5、13）：滚动到字段并聚焦它的控件
- [`trackSubmitFocus`](../../../packages/rx-model/src/entity-form/form-focus.ts#L163)（form-focus.ts:163，AC 13）：判断提交期间焦点有没有被移走
- [`FormInputEcho`](../../../packages/rx-model/src/entity-form/input-echo.ts#L26)（input-echo.ts:26，AC 2）：逐键解析时回显用户打的原文
- [`EntityEditSession`](../../../packages/rx-model/src/entity-detail/edit-session.ts#L58)（edit-session.ts:58，AC 4、10、12、14）：编辑表单与共享实例之间的往来（决定 7）

**Angular**

- [`errorMessages`](../../../packages/rx-model-angular/src/entity-form/rx-entity-form-angular.ts#L366)（rx-entity-form-angular.ts:366，AC 13、15）：宿主传入的与控制器揭示的合并，同一字段多条都显示
- [`trackFieldBlur`](../../../packages/rx-model-angular/src/entity-form/rx-entity-form-angular.ts#L461)（rx-entity-form-angular.ts:461，AC 2）：表单元素装上后接 `trackFieldBlur`，离开字段时调 `touchField`
- [`onFieldChange`](../../../packages/rx-model-angular/src/entity-form/rx-entity-form-angular.ts#L466)（rx-entity-form-angular.ts:466，AC 2）：逐键解析；没通过解析的输入留在控件里并挡住提交
- [`#loadEditTarget`](../../../packages/rx-model-angular/src/entity-detail/entity-detail.ts#L717)（entity-detail.ts:717，AC 4、10、12）：加载出实例时建编辑会话，换记录、取消与卸载时还原没有落库的写入
- [`#hostFormData`](../../../packages/rx-model-angular/src/entity-detail/entity-detail.ts#L261)（entity-detail.ts:261，AC 14）：编辑时取会话的快照，不现读实例
- [`selectTab`](../../../packages/rx-model-angular/src/entity-detail/entity-detail.ts#L534)（entity-detail.ts:534，AC 2）：校验挡住切页签时聚焦第一个出错字段，不出摘要
- [`onFormSubmitted`](../../../packages/rx-model-angular/src/entity-detail/entity-detail.ts#L554)（entity-detail.ts:554，AC 4）：编辑保存
- [`onFormCancelled`](../../../packages/rx-model-angular/src/entity-detail/entity-detail.ts#L596)（entity-detail.ts:596，AC 12）：取消
- [`onSave`](../../../packages/rx-model-angular/src/entity-detail/entity-detail.ts#L621)（entity-detail.ts:621，AC 2、3）：新增保存
- [`#settleIssueFocus`](../../../packages/rx-model-angular/src/entity-detail/entity-detail.ts#L769)（entity-detail.ts:769，AC 5、13）：渲染完成后按 `focusIssues` 的结果聚焦字段、聚焦摘要或播报
- [`EntityIssueSummaryComponent`](../../../packages/rx-model-angular/src/entity-detail/entity-issue-summary.ts#L62)（entity-issue-summary.ts:62，AC 5、7、8、13）：错误摘要与常驻的状态区

**React**

- [`errorMessages`](../../../packages/rx-model-react/src/entity-form/entity-form.tsx#L216)（entity-form.tsx:216，AC 13、15）：宿主传入的与控制器揭示的合并，同一字段多条都显示
- [`trackFieldBlur`](../../../packages/rx-model-react/src/entity-form/entity-form.tsx#L224)（entity-form.tsx:224，AC 2）：表单元素装上后接 `trackFieldBlur`，离开字段时调 `touchField`
- [`onFieldChange`](../../../packages/rx-model-react/src/entity-form/entity-form.tsx#L250)（entity-form.tsx:250，AC 2）：逐键解析；没通过解析的输入留在控件里并挡住提交
- [`editSession`](../../../packages/rx-model-react/src/entity-detail/entity-detail.tsx#L343)（entity-detail.tsx:343，AC 4、10、12）：加载出实例时建编辑会话，换记录、取消与卸载时还原没有落库的写入
- [`hostFormData`](../../../packages/rx-model-react/src/entity-detail/entity-detail.tsx#L388)（entity-detail.tsx:388，AC 14）：编辑时取会话的快照，不现读实例
- [`selectTab`](../../../packages/rx-model-react/src/entity-detail/entity-detail.tsx#L508)（entity-detail.tsx:508，AC 2）：校验挡住切页签时聚焦第一个出错字段，不出摘要
- [`handleFormSubmitted`](../../../packages/rx-model-react/src/entity-detail/entity-detail.tsx#L535)（entity-detail.tsx:535，AC 4）：编辑保存
- [`handleFormCancelled`](../../../packages/rx-model-react/src/entity-detail/entity-detail.tsx#L575)（entity-detail.tsx:575，AC 12）：取消
- [`handleSave`](../../../packages/rx-model-react/src/entity-detail/entity-detail.tsx#L594)（entity-detail.tsx:594，AC 2、3）：新增保存
- [`focusIssues`](../../../packages/rx-model-react/src/entity-detail/entity-detail.tsx#L449)（entity-detail.tsx:449，AC 5、13）：渲染完成后按 `focusIssues` 的结果聚焦字段、聚焦摘要或播报
- [`EntityIssueSummary`](../../../packages/rx-model-react/src/entity-detail/entity-issue-summary.tsx#L34)（entity-issue-summary.tsx:34，AC 5、7、8、13）：错误摘要与常驻的状态区

**Vue**

- [`fieldErrorsByName`](../../../packages/rx-model-vue/src/entity-form/EntityForm.vue#L83)（EntityForm.vue:83，AC 13、15）：宿主传入的与控制器揭示的合并，同一字段多条都显示
- [`trackFieldBlur`](../../../packages/rx-model-vue/src/entity-form/EntityForm.vue#L154)（EntityForm.vue:154，AC 2）：表单元素装上后接 `trackFieldBlur`，离开字段时调 `touchField`
- [`onFieldChange`](../../../packages/rx-model-vue/src/entity-form/EntityForm.vue#L193)（EntityForm.vue:193，AC 2）：逐键解析；没通过解析的输入留在控件里并挡住提交
- [`editSession`](../../../packages/rx-model-vue/src/entity-detail/EntityDetail.vue#L256)（EntityDetail.vue:256，AC 4、10、12）：加载出实例时建编辑会话，换记录、取消与卸载时还原没有落库的写入
- [`hostFormData`](../../../packages/rx-model-vue/src/entity-detail/EntityDetail.vue#L391)（EntityDetail.vue:391，AC 14）：编辑时取会话的快照，不现读实例
- [`selectTab`](../../../packages/rx-model-vue/src/entity-detail/EntityDetail.vue#L474)（EntityDetail.vue:474，AC 2）：校验挡住切页签时聚焦第一个出错字段，不出摘要
- [`onFormSubmitted`](../../../packages/rx-model-vue/src/entity-detail/EntityDetail.vue#L499)（EntityDetail.vue:499，AC 4）：编辑保存
- [`onFormCancelled`](../../../packages/rx-model-vue/src/entity-detail/EntityDetail.vue#L535)（EntityDetail.vue:535，AC 12）：取消
- [`onSave`](../../../packages/rx-model-vue/src/entity-detail/EntityDetail.vue#L557)（EntityDetail.vue:557，AC 2、3）：新增保存
- [`settleIssueFocus`](../../../packages/rx-model-vue/src/entity-detail/EntityDetail.vue#L147)（EntityDetail.vue:147，AC 5、13）：渲染完成后按 `focusIssues` 的结果聚焦字段、聚焦摘要或播报
- [`summaryVisible`](../../../packages/rx-model-vue/src/entity-detail/EntityIssueSummary.vue#L16)（EntityIssueSummary.vue:16，AC 5、7、8、13）：错误摘要与常驻的状态区

**引擎与适配器**

- [`AiaoRxCheckViolationError`](../../../packages/rx/src/AiaoRxError.ts#L323)（AiaoRxError.ts:323，AC 6）：约束名与物理列
- [`AiaoRxUniqueViolationError`](../../../packages/rx/src/AiaoRxError.ts#L368)（AiaoRxError.ts:368，AC 3、4、6）：`fields` 列出约束的全部字段，`field` 是第一个
- [`AiaoRxExclusionViolationError`](../../../packages/rx/src/AiaoRxError.ts#L440)（AiaoRxError.ts:440，AC 6）：约束名与双方区间
- [`save`](../../../packages/rx/src/entity/entity-manager.ts#L453)（entity-manager.ts:453，AC 3）：单条走仓储，带关联草稿走 `mutations`
- [`uniqueConstraintsOf`](../../../packages/rx/src/system/unique-violation.ts#L84)（unique-violation.ts:84，AC 3、4、6）：实体的唯一约束清单，不含主键与高级索引
- [`toUniqueViolationError`](../../../packages/rx-adapter-sqlite-core/src/repository/unique-violation.ts#L48)（unique-violation.ts:48，AC 3、4、16）：SQLite 归一
- [`toUniqueViolationError`](../../../packages/rx-adapter-pglite/src/repository/unique-violation.ts#L65)（unique-violation.ts:65，AC 4、16）：PGlite 归一
- [`toWriteViolationError`](../../../packages/rx-adapter-sqlite-core/src/rx_adapter_mutations.ts#L154)（rx_adapter_mutations.ts:154，AC 3）：SQLite 批量写入，与仓储同一个函数
- [`toWriteViolationError`](../../../packages/rx-adapter-pglite/src/rx_adapter_mutations.ts#L147)（rx_adapter_mutations.ts:147，AC 3）：PGlite 批量写入，与仓储同一个函数

用户现场只证明具体症状，不替代 AC 验收。

## 技术笔记

### 归因流程与职责

保存错误 → 引擎的结构化错误 → `EntitySaveFailure`（归因）→ `FormIssue`（展示）→ 三端的字段提示与摘要。

- 引擎与适配器只说清「哪个实体、哪些属性」。数据库方言识别留在适配器，三端组件不解释 SQL，也不从异常消息里猜属性。
- `rx-model` 负责归因、清除规则、文案、摘要是否出现、焦点该去哪里，全部是控制器状态或纯函数。
- 三端负责渲染、转发失焦、执行聚焦，以及判断「用户是否已经把焦点移走」。最后一项要读 DOM，用共享的 DOM 助手，不各写一份。
- 归不了因就明确是 `unknown`，用受控文案；原始异常保留在 `cause`，不吞掉，也不伪装成字段校验失败。

### 公共错误结构

校验错误沿用 [`FormFieldValidationError`](../../../packages/rx-model/src/entity-form/interfaces.ts#L92)，形状不变。
新增两个结构，都从 `@aiao/rx-model` 与 `@aiao/rx-model/headless` 导出：

```ts
/** 一次保存失败的归因（packages/rx-model/src/entity-detail/save-failure.ts） */
export type EntitySaveFailureKind =
  'unique' | 'check' | 'exclusion' | 'precondition' | 'permission' | 'network' | 'unknown';

export interface EntitySaveFailure {
  readonly kind: EntitySaveFailureKind;
  /** 约束涉及的全部字段，含隐藏与只读；不是本实体的约束或定位不到时为空 */
  readonly fields: readonly string[];
  /** 上述字段在提交那一刻的值 */
  readonly submitted: Readonly<EntityFormData>;
  /** 原始异常 */
  readonly cause: unknown;
}

/** 一条还没解决的问题，字段旁与摘要共用（packages/rx-model/src/entity-form/form-issues.ts） */
export interface FormIssue {
  /** 稳定键：校验为 `field:<字段名>`，保存为 `save` */
  readonly key: string;
  readonly source: 'validation' | 'save';
  /** 相关的可编辑字段，按表单顺序；为空即表单级 */
  readonly fields: readonly string[];
  /** 当前语言的完整文案 */
  readonly message: string;
}
```

归因规则（`attributeEntitySaveFailure(error, submitted, metadata?)`）：

| 原始错误                                       | `kind`         | `fields` 取自                                                                                                                                         |
| ---------------------------------------------- | -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AiaoRxUniqueViolationError`                   | `unique`       | `error.fields`（见「联合唯一所需的最小补充」）                                                                                                        |
| `AiaoRxCheckViolationError`                    | `check`        | 按 `error.constraint` 用 `findCheckByConstraintName` 反查声明，再取 `referencedCheckFields`。不用 `conflicts`：批量写入会重复，增量写入会漏掉没改的列 |
| `AiaoRxExclusionViolationError`                | `exclusion`    | 按 `error.constraint` 用 `findExclusionByConstraintName` 反查声明，取相等列与区间两端。不用 `ranges`：PGlite 的 worker 模式下可能为空                 |
| 预期分支不符、记录已删除（US-547）             | `precondition` | 空                                                                                                                                                    |
| `PermissionDeniedError`、`AiaoRxReadOnlyError` | `permission`   | 空                                                                                                                                                    |
| `isNetworkError(error)` 为真                   | `network`      | 空                                                                                                                                                    |
| 其余                                           | `unknown`      | 空                                                                                                                                                    |

- 约束错误必须属于表单正在编辑的实体：唯一冲突比对命名空间与实体名；CHECK 与区间排他没有命名空间，另核对约束名在本实体元数据里。
  不属于本实体（如随父实体保存的关联草稿冲突）时 `fields` 为空，按表单级提示。
- `fields` 一律是表单用的名字：属性名，外键为 `<关系名>Id`。物理列名在引擎与适配器内转换完，不传到这里。
- 元数据随保存动作传入：`EntityDetailController.save(onSave, { metadata })` 与 `saveEntityDetail(detail, onSave, { metadata })`。
  控制器不长期持有元数据；不传时约束错误按表单级提示。

### 已展示的校验错误归控制器管

表单快照的 `errors` 是全量结果，打开表单时就有值，不能直接渲染。`EntityFormController` 新增「已揭示字段」集合，
快照新增 `visibleErrors`：`errors` 里已揭示的那些，按表单字段顺序（`errors` 自身把解析错误排在最后）。

- `touchField(field)`：字段失焦时调用。字段当前有错才揭示；合法、只读或查看模式下不做任何事。
- `submit()` / `validate()` 不通过：揭示全部出错字段。揭示写在这两个方法里，不写进内部的重算，否则切语言会把全部错误揭示出来。
- 字段变合法：移出集合。之后又改坏时，等下次失焦或提交再揭示。
- `resetVisibility()`：清空集合。`setData`、`cancel` 自己会清；详情控制器的 `open`、`close` 显式调用它，因为 `setData` 遇到内容相同的数据会直接返回。
- `touchField` 与 `resetVisibility` 改变了集合时发 `visibilityChanged`，表单组件据此刷新。

三端各自的 `formErrors` 状态随之删除。解析失败覆盖其他字段、换记录与取消后残留、重验后乱序，都因为只剩一份状态而消失。

**没通过解析的输入**：按 AC 2 阻止保存（决定 1）。三端不再调用 `discardInput`，`EntityFormFieldSnapshot` 增加 `rawInput`，控件优先回显它。
这也是删除 `formErrors` 的前提：继续作废的话，解析错误不在 `errors` 里，会完全不显示。
隐藏字段的解析失败只在 `setField` 的返回值里报告，字段后来变成只读或隐藏时也丢弃它：用户改不了的输入不能一直挡住提交。
三端的文本控件统一为逐键解析。Angular 与 Vue 的长整数、二进制、数组、JSON、键值控件现在在 `change` 时解析，它们的 `fieldChanged` 会因此提前；
否则同一次输入，React 第一个字符就清掉保存错误，另外两端要等离开输入框。

### 提交、会话与草稿

详情控制器要能认出「提交失败」，并把「换会话」与「改草稿」分开计。现在校验不通过、切页签前的校验和语言刷新都只发
`validationChanged`，而改任何字段都算换会话。

- 表单事件新增 `submitRejected { result }`，只由 `submit()` 不通过时发出，查看模式不发。详情控制器原样转发成自己的 `submitRejected` 事件，不并入 `formChanged`。
- 新增保存改为先调 `submit()`，与编辑保存同一条路，不再单独调 `validate()`。之后 `save()` 会再调一次 `submit()`，编辑保存现在就是这样；`submitted` 不换会话，所以没有副作用。
- 切到关系页签前仍调 `validate()`：揭示错误、留在表单，不算提交失败，不出摘要，聚焦第一个出错字段（决定 9）。
- `reset` 事件新增 `reason: 'data' | 'fields' | 'mode'`。

| 表单事件                                                                                               | 换会话 | 算改草稿 | 清除保存失败 |
| ------------------------------------------------------------------------------------------------------ | ------ | -------- | ------------ |
| `reset`（`data`、`mode`）、`cancelled`                                                                 | 是     | —        | 是           |
| `fieldChanged`、`validationErrors`（输入没通过解析）                                                   | 否     | 是       | 看下表       |
| `submitted`、`submitRejected`                                                                          | 否     | 否       | 是           |
| `reset`（`fields`）、`validationChanged`、`visibilityChanged`、`relatedItemsChanged`、`focusRequested` | 否     | 否       | 否           |

控制器按这张表正向列出要处理的事件。现在是反向排除，新增的定位事件会顺带清掉保存失败。
`setData` 改为返回是否真的重置了；Vue 在宿主数据更新后会重放已有输入，没有重置时不重放，否则内容相同的更新也会被当成改草稿。重放包含 `rawInput`。

| 发生了什么                              | 保存失败的提示                                                  |
| --------------------------------------- | --------------------------------------------------------------- |
| 换会话，或详情控制器的 `open` / `close` | 清除；迟到的失败只抛给原调用方                                  |
| 改了相关字段                            | 清除，等再次保存确认                                            |
| 改了无关字段                            | 归因到字段的保留；没有归因的清除（决定 4）                      |
| 语言、显示名或字段配置变化              | 保留，文案重算                                                  |
| 再次点保存，无论校验是否通过            | 清除                                                            |
| 写入冲突区接管（`declined`）            | 不算提交失败：不出摘要、不移焦点，冲突区自己移焦（US-547 AC#9） |

- 「归因到字段」以 `FormIssue.fields`（可编辑的相关字段）为准。约束只涉及隐藏或只读字段时按没有归因处理，否则改什么都清不掉。
- 保存期间改过草稿、之后收到失败：归因到字段的，只有这些字段的当前值都等于 `submitted`、并且没有未通过解析的输入时才显示；没有归因的照常显示（决定 5）。原始失败始终抛给调用方。
- 保存期间改过草稿、之后收到成功：沿用现有行为，结局为 `superseded`，对话框不关，后续编辑保留。
- 详情控制器自己订阅语言变化并重建 `issues`。表单只在有校验错误时才因语言变化发事件，只有保存失败时等不到。

**编辑模式的宿主数据要先修**：三端在写库前就把新值写进共享实例，宿主数据又由「实例 + 字段配置」算出。
保存失败后切语言会重新读实例，得到没落库的新值，于是触发 `setData`：提示丢失，取消的基线也变成没落库的值。改法：

- 宿主数据改用快照，内容是实体的字段值，不是算好的表单数据，这样后来增加的字段也取得到值。
- 重取时机与 `EntityWriteGuard` 相同：库或实例变了就重取，因为实例晚于编辑目标到达。结局为 `saved` 时从实例再取一次，不取提交的数据：冲突区选「保留当前值」时两者不同。
  漏了这一步，不关闭的宿主会退回保存前的旧值。结局为 `superseded` 时不更新，否则丢掉保存期间的后续编辑。
- 写进实例的字段只取「相对快照改过的」加上「这张表单之前写进去、还没落库的」。现在是拿整张表单与实例比：
  如果写入守卫已经把别人改过的字段合并进实例，修正后重试会把它写回旧值（T9 在旧组件上证实：别处改成「别处改的」，重试后库里又是「旧备注」）。这份记录决定 7 也要用。
  「改过」与上次提交并落库的表单值比，不与实例比：冲突区选「保留当前值」时两者不同。之前写进去、又改回原值的字段撤回写入，不拿旧值覆盖别处的新值。
- 没落库的写入按实例登记，同一条记录开着几张表单时共用一份：写入还没有结果就关掉又打开，新表单取写之前的值；两张表单先后被拒，最后离开的还原到已落库的值。
- 取消而表单仍开着时，退回打开时的数据；这张表单已有写入落库（结局为 `superseded`）的，改取实例上的值，否则下次保存会把旧值当成用户的修改写回去。
- 不能改成保存失败就还原实例：US-547 的冲突流程要读实例上的修改。

### 文案

| 情况                                     | 位置                             | 中文文案                                                               |
| ---------------------------------------- | -------------------------------- | ---------------------------------------------------------------------- |
| 单字段唯一                               | 字段旁                           | `{field}已存在，请使用其他{field}。`                                   |
| 多字段唯一，可编辑的有两个以上           | 每个相关字段旁 + 摘要一条        | `{fields}的组合已存在，请调整其中一项。`                               |
| 多字段唯一，可编辑的只有一个             | 字段旁                           | `{field}与其他内容的组合已存在，请调整{field}。`                       |
| 区间排他                                 | 相关字段旁；两个以上时加摘要一条 | `{fields}与已有记录的范围重叠，请调整。`                               |
| CHECK                                    | 同上                             | `{fields}不符合数据规则，请检查后修改。`                               |
| 约束没有可编辑的相关字段，或属于其他实体 | 表单级                           | `有一项不能在此修改的内容与已有数据冲突，请检查关联记录或联系管理员。` |
| 分支不符、记录已删除                     | 表单级                           | 沿用现有整句，含「保存失败：」前缀                                     |
| 权限                                     | 表单级                           | 见决定 2                                                               |
| 连接                                     | 表单级                           | `连接中断，请恢复连接后重试。已填写内容已保留。`                       |
| 未知                                     | 表单级                           | `保存失败，请重试；若仍失败，请联系管理员。已填写内容已保留。`         |

- 单字段还是多字段看约束的字段总数，不看可编辑的有几个，否则「名称 + 隐藏的租户」会误报成名称自身重复。
- 文案只提可编辑的字段，不透露其余字段的名称和值。`{fields}` 用 `Intl.ListFormat` 按这句文案实际命中的目录语言连接：英文界面缺英文目录时文案回退到中文，连接词也用中文。中英两份目录同时补齐。
- 除分支不符与记录已删除外，文案不拼接 `error.message`。

### 错误摘要与定位规则

纯函数 `issueFocusField(issues)`：恰好一条问题、且只涉及一个可编辑字段时返回这个字段，否则返回 `undefined`。

- **摘要何时出现**：只在提交失败（`submitRejected` 或保存失败）那一刻出现，条件是问题不为空且 `issueFocusField` 返回 `undefined`。
  条目与数量随问题同步；减到只剩一条单字段问题或清零时收起，下次提交失败才可能再出现。提交失败时没出摘要的，之后因失焦多出错误也不出。
  例外：相关字段后来变成只读或隐藏，保存失败只剩表单级提示时，摘要也出现，否则这条失败没有地方显示。
- **焦点**：同一时刻，返回了字段就聚焦该控件，否则聚焦摘要；问题为空时不动。保存期间用户改过草稿或移动过焦点，就不移焦点。
  三端在详情控制器的 `submitRejected`、`saveFailed` 之后、界面渲染完成时调用 `focusIssues()`：目标是字段时它自己发出定位请求并返回 `'field'`；返回 `'summary'` 时组件聚焦摘要；返回 `null` 时不动。
  独立使用的 `EntityForm` 没有摘要，提交失败时聚焦第一个出错字段（决定 8）；传入了 `controller` 的由宿主决定。
- **摘要内容**：字段问题按表单顺序，表单级问题在最后。标题为「有 {count} 项需要修改」，只数能定位到字段的问题；只有表单级问题时不出标题。
  同一约束只占一条。能定位的是按钮，点它聚焦第一个相关字段；表单级的是普通文字。
- **摘要位置**：页签栏与页签内容之间。这就是「建议交互方案」说的表单内容起始位置，放在页签内容之外，是为了停在关系页签时也看得见。它取代底部的错误区。加载失败的原因也显示在这里，经摘要组件单独的 `loadError` 输入传入，因为它不在控制器里。`data-testid="entity-detail-errors"` 只挂在可见内容上。写入冲突区（US-547）位置不变。
- **定位**：`EntityDetailController.focusField(field)` 先切到 `type: 'form'` 的页签，再让表单控制器发 `focusRequested`；
  `EntityForm` 等面板显示后滚动并聚焦。查找范围限于表单自身，因为写入冲突区也用 `data-field`。当前表单没有可折叠分组，不处理展开。
- **读屏**：摘要是带标题的 `role="group"`、`tabindex="-1"`，移焦时读出。没有移焦时（用户已移走焦点，或加载失败），改由摘要组件里常驻的 `role="status"` 区播报，两者不同时发生。字段旁的文字保留现有 `role="alert"`。
- **失焦**：焦点离开整个字段才算，移进该控件自己的弹层不算。弹层收起后焦点不在字段内，再补算一次。
  由按下指针引起的失焦，等这次点击结束再揭示，否则错误文字撑开布局，点击会落不到「保存」上（推断）。
  这些判断都在共享助手 `trackFieldBlur` 里，三端只接上和清理。

### 三端接口

三端**没有新增的 props、inputs 或事件**，新增能力都在共用的控制器与助手上，因此同名同义：

| 能力                     | 公共接口                                                                    | Angular                       | React                | Vue                      |
| ------------------------ | --------------------------------------------------------------------------- | ----------------------------- | -------------------- | ------------------------ |
| 宿主传入字段错误         | `fieldErrors`（已有）                                                       | input                         | prop                 | prop                     |
| 自己校验出的错误         | `EntityFormSnapshot.visibleErrors`                                          | 渲染                          | 渲染                 | 渲染                     |
| 没通过解析的输入         | `EntityFormFieldSnapshot.rawInput`                                          | 回显                          | 回显                 | 回显                     |
| 判断离开字段             | `trackFieldBlur(formRoot, onLeave)`，返回清理函数                           | 调用                          | 调用                 | 调用                     |
| 失焦校验                 | `EntityFormController.touchField`                                           | 在 `onLeave` 里调用           | 同左                 | 同左                     |
| 定位字段                 | `EntityFormController.requestFocus` → `focusRequested`                      | 订阅                          | 订阅                 | 订阅                     |
| 聚焦控件                 | `focusFormField(root, field)`                                               | 调用                          | 调用                 | 调用                     |
| 判断焦点是否被移走       | `trackSubmitFocus()`，返回 `moved()`                                        | 调用                          | 调用                 | 调用                     |
| 保存归因                 | `EntityDetailSnapshot.saveFailure`                                          | 读取                          | 读取                 | 读取                     |
| 问题清单与摘要           | `EntityDetailSnapshot.issues`、`summaryVisible`                             | 读取                          | 读取                 | 读取                     |
| 提交失败后的焦点         | `EntityDetailController.focusIssues()`，返回 `'field' \| 'summary' \| null` | 调用                          | 调用                 | 调用                     |
| 摘要组件（内部，不导出） | 输入 `issues`、`summaryVisible`、`loadError`，输出 `focusIssue`             | `EntityIssueSummaryComponent` | `EntityIssueSummary` | `EntityIssueSummary.vue` |

- `trackFieldBlur`、`focusFormField`、`trackSubmitFocus` 要读 DOM，从 `@aiao/rx-model` 导出，不进 headless 入口。
- 保存失败由三端的详情组件用同一个纯函数 `saveIssueFieldErrors(issues)` 按字段展开，经 `EntityForm.fieldErrors` 传入；`EntityForm` 不认识详情控制器。
- 同一字段有多条错误时全部显示：先 `visibleErrors`，再宿主的 `fieldErrors`，文案相同的只留一条。
  字段已有 `visibleErrors` 时，宿主传来的带 `reason` 的错误不再显示：那是表单校验结果的回传，语言或值变了以后会与新文案并列。
- `EntityForm` 的 `formSubmitted`、`formCancelled`、`validationErrors` 触发条件不变，失焦不触发 `validationErrors`。`fieldChanged` 只有上面说的 Angular 与 Vue 那几种控件会提前。
- `EntityDetailSnapshot.error` 继续是原始异常。`formatEntitySaveError`、`revalidateFormField`、`refreshFormValidationResult`
  是公开导出，保留；`formatEntitySaveError` 改为返回上面的受控文案（决定 3）。

### 联合唯一所需的最小补充

1. **错误类**（`packages/rx/src/AiaoRxError.ts`）：`AiaoRxUniqueViolationError` 增加第五个可选参数
   `fields: readonly string[] = [field]`。`field` 恒为 `fields` 的第一项，现有构造与读取不受影响。
2. **约束清单**（新增 `packages/rx/src/system/unique-violation.ts`）：由元数据列出本实体的唯一约束，每条给出种类、声明名、字段名和物理列名。
   包括 `unique` 属性、一对一与 `unique` 关系的外键、普通 `unique` 索引、带 `where` 的条件唯一；读 `indexMap`，含继承来的索引。
   外键的物理列按下标用 `foreignKeyColumnNames` 对 `foreignKeyNames`，`columnNameToPropertyName` 只有属性。
   索引省略 `properties` 时字段名取索引名，与两端建表一致。
   主键不列入：`id` 声明了 `unique: true`，SQLite 现在会把主键冲突归一成 `id`，PGlite 不会，统一为都不归因。
   `isAdvancedIndex` 为真的索引（表达式、生成列、`method`、`dialects`）两端都不归因，原样抛出。
3. **适配器识别**，对不上就原样抛出：
   - SQLite 普通索引报 `表.列, 表.列`，按列集合对。`normalized` 索引报 `index '名'`，按索引名对（推断，由真实引擎用例钉住）。
     索引名含当前表集，只能用 `table-name-resolver.ts` 的 `get_table_name_by_metadata` 与 `get_storage_object_name` 生成，否则检出位的影子表对不上。
   - PGlite 按约束名对，沿用现有的 63 字节截断。名字有三种，都用建表的同一个函数生成：属性与关系外键用 `getTableColumnIndexName`（外键用关系名，不带 `Id`），
     普通唯一索引用 `entityIndexName`（不含命名空间），条件唯一用 `compileConditionalUniqueIndex` 的 `name`。
4. **批量路径**：两个适配器的 `rx_adapter_mutations.ts` 改用与仓储相同的归一函数。`EntityManager.save` 在有关联草稿时走这条路径。

不改数据库唯一性的判定，不改建表语句，不动同步与分支切换的写入路径。

### 红测试清单

先写成失败用例，再实现。`<端>` 指 `packages/rx-model-angular`、`-react`、`-vue`，三端用例名称相同。
标「守护」的断言今天就成立，用来防止改动弄坏它。

| 编号 | 文件                                                                                                                                                                                                                                          | 断言                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | AC                 |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ |
| T1   | `packages/rx-model/src/__tests__/entity-form/visible-errors.spec.ts`（新）                                                                                                                                                                    | 必填为空的表单打开时 `errors` 有值而 `visibleErrors` 为空，此时切换语言仍为空；`touchField` 只揭示出错的该字段；变合法即移出，再改坏要等下次失焦；提交失败按表单顺序揭示全部，解析错误不排到最后；`cancel`、`setData`、`resetVisibility` 清空并通知订阅者；一个字段解析失败不影响其他字段的错误，`submit()` 不通过且 `rawInput` 保留；`setData` 返回是否重置；切换语言或显示名后文案更新、集合不变；`submitRejected` 只在 `submit()` 不通过时发出                                                                                                                                                                                                                                                                                                                                                                         | 1、2、5、9、12、14 |
| T2   | `packages/rx-model/src/__tests__/entity-form/form-issues.spec.ts`（新）                                                                                                                                                                       | 顺序为表单顺序、表单级在后；联合约束只出一条且 `fields` 齐全；隐藏与只读字段不进 `fields` 也不进文案；多字段唯一只剩一个可编辑字段时不说它自身重复；`issueFocusField` 只在单条单字段时返回字段，空清单不出摘要                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | 5、6、7            |
| T3   | `packages/rx-model/src/__tests__/entity-detail/save-failure.spec.ts`（新）                                                                                                                                                                    | 归因表逐行覆盖；其他实体的约束 `fields` 为空；CHECK 的 `conflicts` 缺列或重复时 `fields` 仍完整；除分支不符与记录已删除外，文案不含 SQL、物理表名、约束名与原始消息；`cause` 是原对象                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | 3、6、7、8         |
| T4   | `packages/rx-model/src/__tests__/entity-detail/headless-save-issues.spec.ts`（新）                                                                                                                                                            | 改相关字段清除、改无关字段保留；`setFields`、揭示字段、定位字段都不清保存失败、不作废进行中的保存；约束只涉及隐藏字段时，改任意字段即清除；只有保存失败时切换语言，`issues` 文案更新；校验不通过的再次提交清掉旧保存失败；迟到失败在值未变时显示，值已变或有未通过解析的输入时不显示；`declined` 不出摘要；摘要修到只剩一条单字段问题时收起，之后失焦多出错误不再出现；`focusIssues` 的三种返回值；修正后重试只调用一次落库回调。守护：`cancel`、`open`、`setData` 后不收旧失败                                                                                                                                                                                                                                                                                                                                           | 9、10、11、12、14  |
| T5   | `packages/rx/src/__tests__/system/unique-violation.spec.ts`（新）                                                                                                                                                                             | 约束清单包含单字段、联合、条件、外键（含自定义列名）、继承来的唯一约束，不含主键与高级索引；`fields` 缺省等于 `[field]`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | 6                  |
| T6   | `packages/rx-test/src/unique-violation/`（新契约套件），由 `packages/rx-adapter-sqlite-wasm/src/__tests__/unique-violation-contract.spec.ts` 与 `packages/rx-adapter-pglite/src/__tests__/unique-violation-contract.spec.ts` 各跑一遍真实引擎 | 重复新增、改名重复、联合唯一、条件唯一、`normalized` 唯一、外键唯一（含自定义列名）、批量写入都抛 `AiaoRxUniqueViolationError`，两端 `namespace` / `entity` / `fields` 相同；主键冲突与 `method` 唯一索引两端都原样抛出；同时保存两条同名记录恰好一条成功；原记录不变。检出位影子表的用例只在 SQLite 侧                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | 3、4、6、16        |
| T7   | `<端>/src/__tests__/entity-detail/entity-detail.field-errors.real.spec`（新）                                                                                                                                                                 | 唯一冲突显示在字段旁、标记控件并获得焦点，不出摘要；两项错误时摘要出现并获得焦点；落库失败后停在关系页签，点摘要切回表单并聚焦控件；联合约束两个字段都有提示、摘要一条；隐藏字段、未知、权限、连接错误只在摘要里且不露原文；失焦揭示，移进弹层不揭示，打开下拉不选、点别处后揭示；切关系页签被校验挡住时聚焦出错字段、不出摘要；用户已移走焦点时不抢焦点、由 `role="status"` 播报；换记录（含内容相同的记录）与取消后无残留；保存期间取消、换记录、卸载或改了相关字段，旧失败不影响界面、仍上报；保存期间关掉又打开同一条记录，看到已落库的值；保存期间继续编辑、落库后取消，再保存不写回旧值；宿主换成内容相同的新对象时提示保留；**编辑**保存失败后切换语言，提示、输入与取消基线都不变；编辑保存成功而宿主不关闭，切换语言后仍是新值；编辑重试成功且只写入一次。守护：新增与编辑表单打开时没有错误、焦点不在出错控件上 | 1～3、5～14        |
| T8   | `<端>/src/__tests__/entity-form/` 现有的 `*.real.spec`                                                                                                                                                                                        | 不传 `fieldErrors` 时独立表单也显示自己的校验错误；宿主传入与自己校验出的错误合并、去重、同字段多条全显示；宿主回传旧校验结果后切换语言不出现两条；三端文本控件逐键解析，没通过解析的输入保留在控件里；独立表单提交失败聚焦第一个出错字段。守护：失焦不发 `validationErrors`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | 2、15              |
| T9   | `<端>/src/__tests__/entity-detail/entity-detail.pglite.real.spec`（新，测试依赖加 `@aiao/rx-adapter-pglite`，`store: 'memory'`）                                                                                                              | 新增重名、带关联草稿的新增重名、改名重名、预校验都通过后同时保存，均在字段旁提示；编辑被拒后取消或卸载，共享实例回到已落库的值；别处改了我没动的字段、我的保存因重名被拒，修正后重试不覆盖那个字段                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | 3、4、10、16       |
| T10  | `rx-admin-template/packages/collaboration/e2e/app/workbench.spec.ts`（三端各跑一遍，真实 SQLite WASM）                                                                                                                                        | 重名提示在「分类名」下并获得焦点；带关联草稿的新增重名同样提示；编辑改名重名；两个标签页先后保存同一名称，后者在字段旁提示；修正后列表里该名称恰好一条；有失焦错误时一次点击就能保存                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | 3、4、10、16       |
| T11  | `apps/dev-rx-{angular,react,vue}-e2e/src/entity-form-errors.a11y.spec.ts`（新，三份同内容，登记进 `scripts/audit/e2e-spec-copies.mjs`）                                                                                                       | 只用键盘完成提交失败、进摘要、跳到字段、修正；axe 扫摘要与出错字段无违规；输入时文案更新不移走焦点                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | 5、13              |

三端共用的助手另有公共层用例：`form-focus.spec.ts`、`input-echo.spec.ts`（`entity-form/`）与 `edit-session.spec.ts`（`entity-detail/`，含同一条记录开着几张表单）。

PGlite 能在三端的组件测试环境里加载，T9 按表中的写法落地，不需要改到演示应用里验收。
Angular 包的用例跑在独立的 VM 上下文里，`structuredClone` 复制出的日期不是该上下文里 `Date` 的实例，用例里按内部标签认日期；浏览器没有这个差别。

**会随新契约改动的现有断言**

- `packages/rx-model/src/__tests__/entity-form/headless.spec.ts`：`reset` 事件的全等断言，因为多了 `reason`。
- `packages/rx-model/src/__tests__/entity-detail/save-error.spec.ts`：文案，以及「保留来自其它实体、不可编辑字段或未归一化的写入错误」。
- 三端 `entity-detail.real.spec`：「字段校验反馈贴近输入框」断言两项错误时没有 `entity-detail-errors`；另有「保存失败：…」的断言，含 React 的「切语言…保留引擎错误原文」。
- 三端 `entity-detail.async.spec` 里「保存失败：…」的断言。
- 三端 `entity-detail.write-conflict.real.spec` 的「AC#8 其它写入错误沿用现有呈现」。同文件的分支不符用例不改。
- 三端 `entity-form` 测试的「解析失败的输入…提交仍按最近合法值进行」。
- `packages/rx-adapter-sqlite-core/src/__tests__/repository/SqliteRepository.spec.ts`：复合唯一保留原始错误。
- `workbench.spec.ts` 的「资产分类重名时保留输入」，以及「新增资产时打开标准分类新建弹窗并选中新分类」里的 `保存失败`。

`apps/dev-rx-*-e2e/src/entity-access.spec.ts` 断言提示里有 `tenant:b`，按决定 2 继续成立，不改。

### 实现顺序与并行改动

按依赖分四步，每步先红后绿：①引擎与两个适配器（T5、T6）→ ②`rx-model` 公共层（T1～T4）→ ③三端组件同时改（T7～T9）→ ④e2e（T10、T11）、文档、API 基线。

| 并行改动                                                                                                                  | 与本故事碰到的文件                                                                                                                                                                                                                                                          | 顺序                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| [PR 31](https://github.com/aiao-io/aiao/pull/31)（合批）                                                                  | `requirements/api-baseline/rx-adapter-sqlite-core.json`、`packages/rx-adapter-sqlite-core/src/index.ts`（仅当归一函数要导出）、`requirements/roadmap.md`、`requirements/status-overview.md`                                                                                 | 先于本故事                                                                                                          |
| [PR 26](https://github.com/aiao-io/aiao/pull/26)（协作包）与叠在它上面的 [PR 32](https://github.com/aiao-io/aiao/pull/32) | `packages/rx-model/src/messages.ts`、`requirements/api-baseline/rx-model.json` 与 `rx-model-{angular,react,vue}.json`、`packages/rx-model/README.md`（仅当在此补用法）、`requirements/roadmap.md`、`requirements/status-overview.md`。不碰 `entity-form` 与 `entity-detail` | PR 26 先于本故事，本故事从它合入后的 `main` 起步。PR 32 碰到的是同一批文件，先后皆可，后合入的一方重新生成 API 基线 |
| 分支 `claude/epic-gould-f6779f`（列表修复）                                                                               | 没有同一文件。它改 React `entity-list.tsx`、三端 `entity-list.real.spec`、`packages/rx` 的 `entity-status.ts` 与 `QueryManager.ts`；决定 7 会用到 `entity-status.ts` 的行为，但不改它                                                                                       | 与本故事先后皆可；它与 PR 26 都改 React `entity-list.tsx`，两者之间需要排序                                         |

API 基线在第 ④ 步基于当时的 `main` 重新生成，不手工合并。

### 产品决定

owner 2026-12-24 逐项确认，各项都采用推荐方案。第 1、3、7 项改变已发布的行为。

1. **没通过解析的输入阻止保存**，并保留原始输入。取代三端「作废后按最近合法值提交」的已发布行为。
2. **没有权限时写出作用域**：「没有在 {scope} 保存的权限，请联系管理员。」涉及多个作用域时一并列出；没有作用域时写「没有保存权限，请联系管理员。」；
   授权还没取到时写「还没有取到权限信息，请稍后重试。」同时满足 [US-029](../core/US-029-rbac-owner-role-permission.md) AC#18。
3. **取代三条旧约定**：US-104 AC#3「保存失败：<原因>」、US-104 AC#4「修改字段即消失」、US-547 AC#8「其余按原文」。
   实现 PR 在那三条旁注明由本故事接替。公开导出的 `formatEntitySaveError` 返回内容随之改变。
4. **没有归因的保存错误**，改任意字段即消失。
5. **保存期间改过草稿、之后收到没有归因的失败**，照常提示；已经取消或换了记录的不提示。
6. **文案**：必填沿用「{field} 是必填项」；多个字段名用 `Intl.ListFormat` 连接，中文为「名称和分类」；
   联合唯一只剩一个可编辑字段时写「{field}与其他内容的组合已存在，请调整{field}。」，不说明其他内容是什么。
7. **编辑被拒后离开时还原共享实例**：取消、换记录、组件卸载时，只还原这张表单写进去、又没有落库的字段。
8. **独立使用的 `EntityForm` 提交失败时**，聚焦第一个出错字段，不出摘要。
9. **切到关系页签前校验不通过时**，聚焦第一个出错字段，不出摘要。

### 验证方案

按受影响项目运行 lint、typecheck、test 与覆盖率门禁，再做三框架 API 对称检查。
模拟异常的用例只证明展示，不证明后端支持；后端支持以 T6、T9、T10 为准。没有取得证据的后端或交互保持未验收。

## 实现文件

以下为预计改动的入口，尚未实现。

- `packages/rx/src/AiaoRxError.ts`、`packages/rx/src/system/unique-violation.ts` — 唯一冲突的多字段信息与约束清单。
- `packages/rx-adapter-sqlite-core/src/`、`packages/rx-adapter-pglite/src/` — 仓储与批量写入共用的归一函数。
- `packages/rx-model/src/entity-form/`、`packages/rx-model/src/entity-detail/`、`packages/rx-model/src/messages.ts` — 归因、清除规则、文案、摘要与焦点判定。
- `packages/rx-model-angular/src/`、`packages/rx-model-react/src/`、`packages/rx-model-vue/src/` 的 `entity-form/` 与 `entity-detail/` — 渲染、失焦转发、聚焦与摘要组件。
- `packages/rx-test/src/unique-violation/` — 两个后端共用的契约套件；照 `check-constraint` 的先例，同时登记 `packages/rx-test/package.json` 的 `exports`、`packages/rx-test/vite.config.mts` 的入口、`packages/rx-test/public-contract/baseline.json` 与 `packages/rx-adapter-pglite/vite.config.mts` 的别名。
- `website/docs/entity-model/headless.md` 及英文同名页 — 新增的控制器接口。

## References

- [US-104 表单校验反馈与保存失败展示](US-104-validation-feedback.md) — 前置公共展示能力，已交付范围不包含字段内联错误。
- [US-030 声明式存储约束](../core/US-030-declarative-storage-constraints.md) — 消费已有结构化约束，不扩大其候选范围。
- [US-911 客户端国际化](../future/US-911-client-i18n.md) — 复用当前客户端文案与语言切换能力。
- [约定](../../CONVENTIONS.md) — 用户故事状态、证据和三端交付要求。
