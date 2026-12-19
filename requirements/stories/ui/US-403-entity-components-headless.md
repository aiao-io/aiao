---
id: US-403
title: 实体组件 Headless API 与可定制展示层
status: Done
priority: Medium
epic: epic-003-ui-developer-tools
created: 2026-10-26
updated: 2026-12-19
tags: [ui, headless, rx-model, cross-framework, customization]
---

# 用户故事：实体组件 Headless API 与可定制展示层

## 作为/我想要/以便

**作为** 已有设计系统的应用开发者
**我想要** 通过 headless API 复用实体表单、查询构建器、列表和详情的状态与交互逻辑，自行选择控件、布局和样式
**以便** 将 AiaoRX 实体能力接入自己的 UI，复用字段解析、校验、查询和数据操作能力，减少重复实现。

## 当前问题与证据

当前已公开的逻辑与默认展示需要分别看待：`@aiao/rx-model` 根入口已有表单纯函数、`createQueryBuilderService()` 和列表视图设置能力；本故事补齐公开消费边界及默认组件复用，不重做这些逻辑。消费方替换控件或布局时仍有以下缺口：

- [Angular 样式约定](../../../packages/rx-model-angular/README.md#样式约定重要)明确要求消费方提供 Tailwind CSS + daisyUI 管线；组件模板中的类名参与布局和控件外观。
- [`EntityForm`](../../../packages/rx-model-react/src/entity-form/entity-form.tsx)在同一组件内维护表单数据、解析输入、校验和提交，同时固定渲染网格、fieldset、输入控件与操作按钮；公开的 `EntityFormProps` 没有字段渲染器或布局插槽。消费方要换成自己的表单控件，需要重新编排这部分状态和行为。
- [`QueryBuilderTheme`](../../../packages/rx-model-react/src/query-builder/theme/query-builder-theme.tsx)只提供 `fieldSelector`、`operatorSelector`、`valueInput` 三个替换点；根布局、分组和规则行的展示不在该主题接口内。
- [`createListTable`](../../../packages/rx-model/src/entity-table/vtable/table-factory.ts)和 [`createTheme`](../../../packages/rx-model/src/entity-table/vtable/table-theme.ts)分别绑定 VTable 渲染与 daisyUI CSS 变量；[`rx-model` 根入口](../../../packages/rx-model/src/index.ts)同时值导出展示设施与逻辑入口，包 manifest 把 VTable 和编辑器列为必装 peer。只消费表单纯函数也无法从安装合同中排除表格依赖。
- [`list-view.ts`](../../../packages/rx-model/src/entity-list/list-view.ts)与 [`list-view-settings.ts`](../../../packages/rx-model/src/entity-list/list-view-settings.ts)已经由根入口导出。列表视图、列设置及其持久化是当前兼容基线，阶段 C 须复用并隔离其中的展示依赖，不能以 headless 改造重新定义已发布的视图语义。

复验方式：检查上述符号及其公开接口，沿表单输入到提交的调用链、查询构建器主题接口和表格创建链路核对。这里描述源码边界，不声称已有具名消费方的接入故障。

## 需求定义

本故事中的 **headless** 指：公开可独立使用的状态、动作、事件及必要的交互绑定，消费方拥有 DOM 结构、控件、布局和视觉样式的决定权。

共享核心负责元数据、值转换、校验、查询和状态转换；Angular / React / Vue 绑定负责框架响应性及生命周期；现有默认组件使用同一套逻辑提供开箱即用的展示。

默认组件继续保持现有入口、参数、事件、外观和行为。选择 headless 的消费方可使用普通 CSS 或自己的设计系统，无需接入 Tailwind / daisyUI。

## 交付阶段

| 阶段 | 交付内容                                                                                | 独立验收价值                                                     | 前置         | 状态 |
| ---- | --------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | ------------ | ---- |
| A    | 共享契约、稳定公开入口、EntityForm headless 与三框架绑定                                | 用自己的控件完成实体表单，复用解析、校验、提交与取消             | 无           | ✅   |
| B    | QueryBuilder 已有 service 的独立消费与三框架绑定、默认展示复用                          | 自定义分组、规则行和控件，生成与默认组件等价的查询               | A 的共享契约 | ✅   |
| C    | EntityList / EntityDetail / EntityDialog / QueryTable 的状态与动作边界，VTable 可选装配 | 自定义列表工具栏、详情布局、弹窗外壳和数据展示，继续复用数据操作 | A、B         | ✅   |
| D    | 独立消费示例、依赖边界验证与文档                                                        | 三框架消费方按文档接入自己的样式，并能继续使用默认组件           | A、B、C      | ✅   |

当前已具备公开控制器和三框架绑定，默认表单、默认 QueryBuilder、默认 EntityList / QueryTable 与默认 EntityDetail 都已消费同一套控制器（列表控制器以活查询取数，数据仍实时更新），三框架无样式管线的最小示例已在仓外安装的消费者里跑通（AC#18）。默认组件的兼容（AC#14）由三端真实组件用例、生产构建 e2e 与默认主题对照共同验证，A～D 全部验收通过。

三个演示应用（`apps/dev-rx-{angular,react,vue}` 的 `/headless` 页）已用自有控件与普通 CSS 走通表单、筛选、列表和详情弹窗，三端共用 `headless-entity.spec.ts` 在开发服务器与生产构建上各跑通，并核对到该页面的静态依赖闭包不含 VTable。这些页面运行在带 Tailwind / daisyUI 管线的应用里；无管线的独立示例与仓外安装分别见 AC#18 与 AC#13。该验证补齐了查询构建器所需的字段、操作符、能力与文案入口，并把基线、国际化和各框架接入要点写入[接入文档](../../../website/docs/entity-model/headless.md)。

每阶段都包含 Angular / React / Vue 等价能力及默认组件回归；单框架实现不能关闭该阶段。整个故事仅在 A～D 全部验收通过后进入 Done。

## 范围边界

### In Scope

- `packages/rx-model` 与 `packages/rx-model-{angular,react,vue}` 的实体组件能力。
- EntityForm 的字段状态、模式、输入解析、校验、提交、取消及输入数据重置。
- QueryBuilder 的查询状态、分组与规则操作、字段和操作符选择、值变更、校验及查询输出。
- EntityList 的查询、排序、分页、选择和已有增删改动作；已有能力约束、撤销/重做及手动排序行为随逻辑一起保留。
- EntityDetail 的创建草稿、保存/取消、Tab 与关系视图状态；EntityDialog 的打开/关闭、结果与生命周期接口允许消费方连接自己的弹窗。
- QueryTable 的查询状态与数据操作可脱离默认工具栏和 VTable 使用；EntityTable 保留为可选渲染适配，不强迫 headless 消费方使用它。
- 三框架公开契约、生命周期清理、默认组件复用、可选展示依赖、消费示例与迁移说明。

### Out of Scope

- 将 CodeMirror 代码编辑器、DevTools 面板、回放播放器或 `packages` 下其他 UI 一次性重写为 headless；它们按各自定制痛点另行立项。
- 重写或替换 VTable / CodeMirror 渲染引擎；不承诺将 VTable 的全部单元格能力抽象成通用表格引擎。
- 新增一套通用 Button / Input / Dialog 设计系统，或内置适配所有第三方组件库。
- 删除现有默认 UI、改变默认样式或破坏既有公开 API。
- 改动数据库、权限、撤销/重做或查询语义；本故事复用已有能力。
- 从实体 schema 生成整个应用或实现模型驱动后台工作台。

## 验收标准

### 阶段 A：共享契约与表单

| #   | 前置条件                                                          | 操作                                                      | 预期结果                                                                                                     | 状态 |
| --- | ----------------------------------------------------------------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ---- |
| 1   | 使用任一框架绑定，消费方没有 Tailwind / daisyUI 管线              | 通过公开入口创建 headless 表单，并用自己的 DOM 和控件绑定 | 字段、状态和动作可用；入口不自动渲染默认表单，不注入 CSS，也不要求固定布局或视觉类名                         | ✅   |
| 2   | 字段包含已有支持类型、格式及关系候选，模式为 create / edit / view | 读取字段配置、值、只读状态和展示值                        | 消费方取得完整渲染所需数据；字段可见性、格式与模式语义与默认表单一致，view / readonly 不能经编辑动作产生修改 | ✅   |
| 3   | 使用自定义控件绑定字段                                            | 输入合法值、非法值和空值                                  | 沿用严格解析与校验规则；合法值输出既有字段变更语义，解析失败可读取错误且不覆盖最近合法值                     | ✅   |
| 4   | 表单包含必填或其他已有约束                                        | 提交合法数据与不合法数据                                  | 仅合法数据产生提交结果；不合法数据暴露按字段定位的错误，消费方可自行展示                                     | ✅   |
| 5   | 已修改表单，或宿主更新传入数据                                    | 分别执行取消、重置及输入数据更新                          | 本地数据和事件语义与现有默认表单一致，后续提交不会使用旧输入残留                                             | ✅   |
| 6   | 已有默认表单消费代码                                              | 保持原接入方式执行编辑、校验、提交和取消                  | 入口、参数、事件与默认外观保持兼容；默认组件复用 headless 逻辑，状态仅有一份                                 | ✅   |

### 阶段 B：查询构建器

| #   | 前置条件                               | 操作                                                 | 预期结果                                                                          | 状态 |
| --- | -------------------------------------- | ---------------------------------------------------- | --------------------------------------------------------------------------------- | ---- |
| 7   | 使用 headless 查询构建器和自定义展示   | 新增、删除、修改 AND / OR 分组及规则，调整嵌套与顺序 | 可通过公开动作完成现有查询编辑能力，消费方可替换根布局、分组、规则行及字段/值控件 | ✅   |
| 8   | 查询包含关系字段、子查询及不合法输入   | 更新字段、操作符和值，执行校验与转换                 | 字段联动、校验和输出查询与默认构建器等价；错误可由消费方定位和展示                | ✅   |
| 9   | 已有 QueryBuilder 及三框架主题注入用法 | 保持原接入方式编辑查询                               | 主题入口、拖拽/键盘交互与输出事件保持兼容；默认展示复用同一查询状态和动作         | ✅   |

### 阶段 C：列表、详情与可选渲染

| #   | 前置条件                                                                              | 操作                                                                 | 预期结果                                                                                                   | 状态 |
| --- | ------------------------------------------------------------------------------------- | -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ---- |
| 10  | headless EntityList / QueryTable 已连接实体查询                                       | 使用自定义工具栏和数据展示执行筛选、排序、分页、选择及已有增删改动作 | 状态与动作无需访问默认组件内部；查询切换后不混入旧查询结果，数据操作沿用既有语义                           | ✅   |
| 11  | 配置已有能力约束、历史插件或手动排序实体                                              | 经 headless API 执行受限动作、撤销/重做及排序                        | 可用性状态可读取；执行结果与默认组件及已有权限/能力契约一致，不新增授权规则或绕过已有约束                  | ✅   |
| 12  | headless EntityDetail 使用自定义布局和弹窗                                            | 切换 Tab / 关系视图，创建实体并分别取消、保存                        | 可读取所需状态并调用公开动作；创建草稿仅在保存时持久化，取消不留下实体；关闭结果与资源清理可接入消费方弹窗 | ✅   |
| 13  | 消费方只使用 headless 表单、查询、列表或详情，未安装 VTable                           | 安装公开包、导入 headless 入口并构建最小应用                         | 安装与运行不要求 VTable；该入口的运行时依赖图不引入默认 UI、VTable 或其编辑器，表格渲染保持可选装配        | ✅   |
| 14  | 使用现有 EntityTable / QueryTable / EntityList / EntityDetail / EntityDialog 默认组件 | 执行原有查询、编辑、弹窗、选择、拖拽、缩放及键盘操作                 | 原有公开入口、默认主题、可访问性交互和功能保持兼容，VTable 渲染路径仍可用                                  | ✅   |

### 阶段 D：消费证明与质量门禁

| #   | 前置条件                                                                 | 操作                                                                             | 预期结果                                                                                             | 状态 |
| --- | ------------------------------------------------------------------------ | -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ---- |
| 15  | Angular / React / Vue 使用同一实体和行为场景                             | 对拍表单、查询构建器、列表和详情状态、动作及事件序列                             | 三框架能力和语义对称；框架惯用命名差异有映射说明，共享领域状态转换不复制三份实现                     | ✅   |
| 16  | headless 实例存在响应式订阅、待完成查询或事件绑定                        | 卸载/销毁实例、切换数据源、重复挂载                                              | 订阅和事件按生命周期清理；旧任务结果不更新新实例，无重复监听与写入                                   | ✅   |
| 17  | 不存在 document / window 的 Node 环境                                    | 导入框架无关 headless 核心并执行字段解析、校验和查询状态转换                     | 导入与这些纯逻辑操作成功，不隐式初始化 DOM、表格或默认展示                                           | ✅   |
| 18  | 三框架各有一个只通过公开包入口消费的最小示例，无 Tailwind / daisyUI 管线 | 用自定义控件和普通 CSS 完成表单录入、查询筛选、列表与详情编辑                    | 完整闭环可运行；与默认组件样例的业务结果一致，消费方可独立改变结构、控件与外观                       | ✅   |
| 19  | 使用默认组件或 headless 交互绑定构建自定义展示                           | 按文档连接标签、错误关联、禁用状态、键盘与焦点行为，并运行自动化用例             | 默认组件原有可访问性不退化；文档明确库提供的绑定和消费方需完成的语义/焦点接线，自定义示例可操作      | ✅   |
| 20  | 各阶段实现完成                                                           | 运行三框架 API 对称检查、相关测试、覆盖率、lint、typecheck、构建及公开包消费验证 | 检查全部通过；新增逻辑遵循 TDD，核心逻辑覆盖率 ≥90%、框架绑定 ≥80%，公开入口具备类型声明及中文 TSDoc | ✅   |
| 21  | 消费方希望选择接入方式                                                   | 按文档分别接入默认组件与 headless API                                            | 文档给出三框架等价用法、状态/动作/事件契约、样式与依赖要求、交互接线责任及渐进迁移步骤               | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

## 验收证据

- **AC#1**：三框架最小示例（[scripts/examples/headless-ui/](../../../scripts/examples/headless-ui/)）没有 Tailwind / daisyUI 管线，只从公开入口导入；表单用 `useEntityForm` / `injectEntityForm` 取字段、状态与动作，标签、输入、错误与布局都是示例自己的 DOM 和普通 CSS。发布消费门禁在 Chromium 里核对页面只有示例自己的 `app.css`、库没有注入任何 `<style>`，表单的必填校验、错误关联与提交都由示例接线完成（详见 AC#18）。
- **AC#2**：字段快照给出渲染所需的全部状态：配置、值、错误、只读、隐藏标记（`hidden`）、展示值与关系候选（`relatedItems`，读自 `relatedEntityProvider`，只含 `id` 与显示名）。核心用例 [headless.spec.ts](../../../packages/rx-model/src/__tests__/entity-form/headless.spec.ts) 覆盖可见性、关系候选与按候选回显的展示值，以及 view 与只读字段经 `setField` 不改数据、不发事件、不进变更集。三端默认表单的只读展示值与关系下拉候选都读同一份快照（React 原先另算一份展示值，已删去），各类型与 format 的展示由三端默认表单的既有用例经控制器验证。顺带修复：Angular / Vue 默认表单的只读关系显示名在关联列表加载后不刷新——provider 读信号 / ref、引用不变，控制器只在换 provider 时重算。现在同一 provider 再次传入也会重读候选，Angular 绑定在 effect、Vue 绑定在 `watchEffect` 里重读，候选变化只发 `relatedItemsChanged`，不再发 `reset`：不清消费方自存的输入，也不让详情进行中的保存失效。变异核对：恢复「同一 provider 不重读」，核心、Angular、Vue 的对应用例变红；Vue 绑定改回按引用 `watch`，Vue 用例变红；详情把 `relatedItemsChanged` 计入保存会话，保存用例变红。
- **AC#3 / AC#4**：合法值写入并发出带旧值的 `fieldChanged`；非法值保留最近合法值，错误按字段可读并阻止提交；空值解析为 `null`，再由必填等约束在校验与提交时按字段报出（核心用例同上）。三端 `/headless` 页用自有控件走通必填校验、解析失败保留原始输入并拒绝提交，三端共用 [headless-entity.spec.ts](../../../apps/dev-rx-react-e2e/src/headless-entity.spec.ts)。
- **AC#5**：宿主更新输入后，提交使用新数据，变更集相对新输入计算，取消回到新输入；`setEntity` 只取字段对应的值，并清掉旧输入与解析失败（核心用例）。三端默认表单各有「改了草稿后宿主换 `data`，再提交、再取消」用例；绑定用例覆盖字段与模式更新保留草稿、`data` 内容变化才重置。
- **AC#6**：三端默认表单的数据、解析、校验、提交、取消、只读展示值与关系候选都来自同一个表单控制器。React 默认表单的 `onFieldChanged` 改为原样转发控制器事件：同一次交互里连续写入时，第二次的旧值是第一次写入的值，与 Angular / Vue 一致（原先取渲染时的值）。三端默认表单的既有用例（各类字段控件、format 控件、四条输出链路）未改动即通过。复验：`pnpm nx run-many -t test --projects=rx-model,rx-model-angular,rx-model-react,rx-model-vue`。
- **AC#7**：控制器的公开动作覆盖现有查询编辑：新增、删除、修改分组与规则，切换 AND / OR，`moveItem` 调整嵌套与顺序，查询输出随状态变化；超过嵌套上限、分组移进自身照旧被拒且状态不变，只读控制器拒绝全部写动作（核心用例 [headless.spec.ts](../../../packages/rx-model/src/__tests__/query-builder/services/headless.spec.ts)）。三端绑定各有一份自定义展示用例（如 [React](../../../packages/rx-model-react/src/__tests__/headless-query-builder.spec.tsx)）：根布局、分组、规则行与字段 / 操作符 / 值控件都是用例自己的 DOM 和原生控件，经 `useQueryBuilder` / `injectQueryBuilder` 加规则、填值、加嵌套分组与规则、换字段与操作符、切换组合、上移分组、删规则与分组，三端得到同一份查询输出。
- **AC#8**：默认查询构建器的联动规则移进核心，三端默认组件改为调用同一组函数：新增规则的起始操作符与值（`defaultQueryRule`）、换字段（`queryRuleFieldChange`）、换操作符（`queryRuleOperatorChange`）、添加子条件（`defaultQuerySubcondition`）与拖放落点（`resolveQueryDrop`）。它们从 `/headless` 导出，自定义展示与默认构建器用的是同一份实现。`ValidationError` 新增 `ruleId`：同一字段有多条规则时定位到出错的那一条；子查询里的错误归到外层的关系规则，`field` 带外层前缀。核心用例 [rule-linkage.spec.ts](../../../packages/rx-model/src/__tests__/query-builder/utils/rule-linkage.spec.ts) 与上面的 headless.spec.ts 覆盖关系字段加子条件后的输出、换字段与换操作符清掉值和子查询、错误定位与拖放；三端自定义展示用例把错误显示在出错的那一行。顺带收紧：三端默认规则行用例原先用 `toEqual` 断言 `where: undefined`，键不存在也能通过，而 `updateRule` 按展开合并，缺这个键就保留旧子查询；改为 `toStrictEqual`。变异核对：换字段、换操作符不再清子查询，核心与三端默认规则行用例都变红（收紧前 Angular、Vue 全绿）；拖放落点去掉同组前移时的下标修正，核心与三端默认分组用例变红；校验错误不带 `ruleId`，核心与三端自定义展示用例变红。
- **AC#9**：三端默认 QueryBuilder 与 SubqueryBuilder 改为创建 headless 的 `QueryBuilderController`（与自定义展示同一个控制器），不再直接持有 `QueryBuilderService`；控制器补上 `setMaxNestingLevel`，供子查询构建器与 Vue 构建器跟随 `maxDepth`。新增规则、换字段、换操作符、添加子条件与拖放落点此前已改调核心函数（见 AC#8），各删去一份重复实现（Angular / Vue 分组组件只供自身模板调用的 `onItemDrop` 去掉了不再读取的下标与是否分组参数）。主题入口、拖拽 / 键盘与输出事件不变：改用控制器这一步没有改动既有用例，三端默认查询构建器的用例（React 128、Angular 152、Vue 158 条）照常通过；三端生产构建上 `entity-model.spec.ts` 的筛选弹层重查与规则拖动占位、`entity-model-parity.spec.ts` 复跑通过。换成控制器后，默认构建器已显示的校验文案跟随应用语言刷新（此前不刷新）：三端各加一条用例，切换语言后 `validationChange` 发出英文文案、`queryChange` 不重发；把默认构建器换回直接用服务，三端这条用例都变红。
- **AC#10**：三端 `/headless` 页只经 `/headless` 入口取列表的状态与动作，工具栏、表格与分页都是页面自己的：翻页、排序（换排序回到首页，不混入旧页）、勾选删除、查询构建器输出驱动列表，表单与详情弹窗的新建、编辑经列表控制器的 `create` / `update` 落库并重新取数，数据源是应用里真实的 AiaoRx 仓库（[headless-entity.spec.ts](../../../apps/dev-rx-react-e2e/src/headless-entity.spec.ts)，三端同一份，生产构建上跑）。查询切换后不混入旧结果：切换查询立即清掉旧页，过期查询的结果丢弃，写入期间启动的刷新在写入完成后失效，部分删除失败只移除成功项（[headless-lifecycle.spec.ts](../../../packages/rx-model/src/__tests__/headless-lifecycle.spec.ts)、[headless-contracts.spec.ts](../../../packages/rx-model/src/__tests__/headless-contracts.spec.ts)）。QueryTable 控制器继承列表控制器，三端绑定用例用同一组输入对拍两者。
- **AC#11**：列表与 QueryTable 控制器接入默认列表用的同一套历史与手动排序。`history` 接 `rx.versionManager.history()`，`snapshot.history` 可读撤销 / 重做数量、可用性与子分支停止原因；`snapshot.reorder.canReorder` 由默认列表的拖拽判据 `canReorderEntityList` 从控制器状态得出，落库走消费方给的 `Repository.reorder()`。核心用例 [headless-history-reorder.spec.ts](../../../packages/rx-model/src/__tests__/entity-list/headless-history-reorder.spec.ts) 逐条覆盖判据的否决条件，以及执行、拒绝、失败、视图切换和能力约束下新增 / 编辑 / 删除 / 重排的拒绝（写入回调零调用）。三端绑定各有一份真实栈用例（内存适配器 + `@aiao/rx-plugin-history` + `Repository.reorder()`，如 [React](../../../packages/rx-model-react/src/__tests__/headless-history-reorder.real.spec.tsx)），场景取自默认列表的真实用例：同一个按 `completed` 分组的 `Task`、同一个钉住进行中任务的固定条件，把第三行移到首位后数据库顺序与默认列表拖放结果相同（`丙 甲 乙`）；没钉住分组时、`update: 'system'` 的实体上都不能重排，后者也不能编辑，仓库方法零调用；撤销撤回行内修改并重新加载，重做再次应用，数据库同步变化。复验：`pnpm nx run-many -t test --projects=rx-model,rx-model-angular,rx-model-react,rx-model-vue`。变异核对：分别去掉撤销前中止查询、只读行判据、用户条件判据、就地移动、未完成写入时的重新发布，核心用例各自变红；Vue 绑定不按原对象读取 `history` / `reorder` 时，选项放进 `reactive()` 的用例因实体元数据被深层代理而报错。
- **AC#12**：三端 `/headless` 页用自有 `<dialog>` 与布局接详情控制器：新建后取消，弹窗关闭、结果为 `cancelled`、不留实体；空保存被拒绝并留在弹窗，补全后保存落库、结果为 `saved`；编辑时切到「系统字段」页签再切回，保存后列表与刷新读回都更新；Esc 按取消处理，焦点回到打开按钮（[headless-entity.spec.ts](../../../apps/dev-rx-react-e2e/src/headless-entity.spec.ts)，三端同一份）。核心用例覆盖保存重入、取消或关闭重开后不收旧保存结果、保存失败保留草稿，以及弹窗的打开、关闭、结果与资源清理（[headless-lifecycle.spec.ts](../../../packages/rx-model/src/__tests__/headless-lifecycle.spec.ts)、[headless-contracts.spec.ts](../../../packages/rx-model/src/__tests__/headless-contracts.spec.ts)）。关系视图：`buildDetailTabs` 改从 `/headless` 导出；默认详情页关系表格的固定查询与新建预填移进核心（`buildRelationFixedQuery` / `buildRelationFixedFormData`），三端默认组件改为调用，删去三份重复实现。三端各有一份真实栈用例（内存适配器 + Repository，如 [React](../../../packages/rx-model-react/src/__tests__/headless-detail-relation.real.spec.tsx)）：页签取自实体元数据，切到一对多关系页签后，列表控制器只列出当前实体的关联记录，在关系视图里新建的记录外键指向当前实体。变异核对：固定查询不带条件、新建不预填外键，核心与三端真实栈用例都变红（Angular / Vue 的默认详情用例同样变红）。
- **AC#16**：Angular 与 Vue 绑定在宿主销毁 / 卸载时退订并释放控制器：同一宿主上的六个绑定（表单、查询构建器、列表、详情、弹窗、QueryTable）各释放一次，释放后写动作报错，销毁前发出的列表查询晚到也不写快照，同时挂载的另一个宿主照常工作（两端 `headless-bindings.spec.ts`；去掉绑定里的 `dispose()`，两端用例变红）。React 绑定按 StrictMode 回放与 `<Activity>` 隐藏的语义只增减订阅、不终结控制器：卸载后不留监听，重显沿用同一控制器与草稿（React `headless-bindings.spec.tsx`）；宿主不调用 `dispose()` 时控制器仍可回收。[headless-weak-subscriptions.spec.ts](../../../packages/rx-model/src/__tests__/headless-weak-subscriptions.spec.ts) 用真实 GC（本包测试 worker 以 `--expose-gc` 启动）验证表单、查询构建器、详情、列表与 QueryTable 在翻译运行时的 `changes$` 或历史来源仍存活时都能回收。它查出查询构建器此前回收不了：翻译回调与引用 `this` 的箭头函数同处构造函数作用域，V8 让同一作用域的闭包共享上下文，回调因此连带持有控制器；回调改为静态方法后通过，把它改回构造函数里的闭包，用例变红。原先用替身 `WeakRef` 的用例验不出这一点。Angular 与 Vue 卸载时退订历史来源，见两端真实栈用例。 核心用例覆盖切换查询或视图、外部数据更新与销毁后旧查询、旧写入、旧保存结果都不再发布（[headless-lifecycle.spec.ts](../../../packages/rx-model/src/__tests__/headless-lifecycle.spec.ts)）。三端 `/headless` 页客户端路由离开再回来三次，每次都是新实例、列表照常取数，之后一次提交只产生一条记录（[headless-entity.spec.ts](../../../apps/dev-rx-react-e2e/src/headless-entity.spec.ts) 的生命周期用例）。
- **AC#13**：发布消费门禁的 `model-headless` 组合（[release-consumers.mjs](../../../scripts/audit/release-consumers.mjs)），复验：`pnpm nx run @aiao/source:release-consumers -- --combo=model-headless`。真实 `pnpm pack` 出四个模型包及其 `@aiao/*` 依赖的 tgz，在工作区外的临时目录分别用 npm 与 pnpm 安装（pnpm 不开 auto-install-peers，必装 peer 显式列出），不装 `@visactor/vtable` 与 `@visactor/vtable-editors`。四个入口分别从 `@aiao/rx-model/headless` 与三框架绑定的 `/headless` 导出六个控制器工厂或绑定：消费端 `tsc` 通过，esbuild 打成 Node 包能构建、能运行；依赖闭包里没有图标库与输入控件库（`lucide*`、`@ui-sdk/*`），消费者的 `node_modules` 里没有 `@visactor`。把根入口的 `createListTable` 加进同一入口时，esbuild 因解析不到 `@visactor/vtable` 构建失败——验的是引到 VTable 就失败，而不是碰巧没引。VTable 在四个模型包里都声明为可选 peer（`peerDependenciesMeta`），npm 与 pnpm 都不会替消费者装它；表格渲染仍从根入口装配，由要默认表格的消费者自己安装 VTable。
- **AC#15**：三端 headless 子路径的导出按 `inject*` ↔ `use*`、`Inject*Return` ↔ `Use*Result` 换算后都是同样 18 个（取自 API 表面基线），Angular 另有 `AngularHeadlessOptions`，用于接收 signal 或 getter 输入。文档「三框架对照」列出核心工厂、三端绑定、快照形态、输入与释放方式的对应（[headless.md](../../../website/docs/entity-model/headless.md)）。三端绑定只做输入同步与订阅，`controller` 就是核心实例；默认组件里原先三端各写一份的领域转换已收进核心：表单（AC#6）、查询构建器的联动与拖放（AC#8）、详情的关系页签（AC#12）。同场景对拍：自定义展示的查询构建器、详情关系视图、列表撤销 / 重做与排序、绑定生命周期各有三端同场景用例；`/headless` 页的 e2e 与可访问性用例三端内容一致，由 `audit:e2e-spec-copies` 守护。
- **AC#19**：默认组件的可访问性不退化：三端既有的 `entity-list-keyboard.a11y.spec.ts`（只用键盘定位记录、打开详情、删除，焦点回到原来那一行，四种状态 axe 零违规）与 `entity-form-ui-sdk-controls.a11y.spec.ts` 在本故事改动默认组件后于生产构建复跑通过。自定义展示：新增三端内容一致的 [headless-entity.a11y.spec.ts](../../../apps/dev-rx-react-e2e/src/headless-entity.a11y.spec.ts)，`/headless` 页的表单、筛选、列表与打开的详情弹窗 axe 零违规；提交失败时焦点落到第一个出错的控件，控件带 `aria-invalid` 与 `aria-required`，可访问描述就是错误文本，填入合法值后 `aria-invalid` 撤掉；弹窗打开后焦点在弹窗内，Esc 关闭后焦点回到打开按钮。文档「依赖和交互责任」写明库提供的状态（字段快照的 `error`、`readonly`、`hidden`、`config.required`，`submit()` 的错误列表，弹窗开关与结果）和消费方要完成的语义与焦点接线。
- **AC#20**：三框架对称见 AC#15。四个模型包 `pnpm nx run-many -t test lint typecheck build --projects=rx-model,rx-model-angular,rx-model-react,rx-model-vue` 通过；公开包消费：`pnpm verify:headless-consumer` 与发布消费门禁 `model-headless` 组合通过。覆盖率按本故事的新增逻辑计：核心的 headless 逻辑（表单、查询构建器、列表、详情、弹窗、QueryTable 控制器，查询联动与关系页签）合计语句 98.68%、分支 95.62%、函数 99.49%、行 99.85%，每个文件四项都在 92% 以上；三端绑定文件四项都在 83% 以上。补测的是此前只经绑定或默认组件间接走到的公开动作（[headless-controller-actions.spec.ts](../../../packages/rx-model/src/__tests__/headless-controller-actions.spec.ts) 与三端绑定用例里弹窗 `open` 输入、只传 `entity`、不传字段三条），抽查变异：取消选择改成总是追加、换字段不判等、绑定不跟随 `open: false`，对应用例都变红。整包口径：`rx-model` 语句 94.18%、分支 87.82%、函数 94.5%、行 95.46%，分支缺口在 VTable 编辑器等展示代码（如 `text-number-editor.ts` 74 条未覆盖分支）；三端绑定包四项都在 86% 以上。公开入口：`package-api-docs` 审计四个模型包通过（补上 Angular / Vue 拖拽类型 `QueryDropMode` 等三处缺的 TSDoc），三端 `/headless` 入口的导出都有中文 TSDoc。
- **AC#14**：取数模型按 owner 的决定：列表控制器增加活查询取数模式，默认组件改用控制器之后数据仍实时更新；`load` + 显式刷新保留给 headless 自定义场景。
  - 列表控制器：`watch` 与 `load` 二选一。有订阅者时才订阅活查询（第一个订阅者登记时开始，最后一个退订或 `dispose()` 时停止），按查询、排序与窗口订阅，推送即替换记录；换查询、排序或页码时重新订阅，旧流迟到的推送不落进列表；`loadMore()` 按页扩大窗口并保留已显示的记录；写入之后不重新取数。`queueUpdate` + `onUpdateMany` 把同一微任务里的改动按行合并、一次落库，排入即算未完成写入、重排随之关闭。快照里的记录、排序与选择只在内部数组换了才换新数组，表格按引用重绘不受状态、历史计数等无关事件打扰；数据源推来同一批原地更新的实例同样换新数组。核心用例 [headless-live.spec.ts](../../../packages/rx-model/src/__tests__/entity-list/headless-live.spec.ts)。
  - 默认 EntityList / QueryTable：当前实体的用户条件、排序、记录与加载、无限滚动、勾选、能力、撤销 / 重做、拖拽重排、行内编辑合并写入与删除都在 `createRepositoryListController`（QueryTable 控制器子类，三端共用这一份装配，[repository-list.ts](../../../packages/rx-model/src/entity-list/repository-list.ts)）里，组件只同步输入、渲染快照；QueryTable 的记录、加载与触底加载取自它。活查询数据源与行内改动落库也是三端共用（`createEntityListCursorWatch`、`applyEntityRowChanges`）。分组、选择模式与级联草稿这三项展示形态在组件里与 `reorder.canReorder` 合取。关联字段的候选仍由各关联实体的无限滚动活查询提供，自关联读控制器的记录；`dataSource` 独立数据源按其契约由宿主负责。US-542 的外部只读、撤销开关与行装饰用例原样通过。核心用例 [cursor-watch.spec.ts](../../../packages/rx-model/src/__tests__/entity-list/cursor-watch.spec.ts)、[row-changes.spec.ts](../../../packages/rx-model/src/__tests__/entity-list/row-changes.spec.ts)、[repository-list.spec.ts](../../../packages/rx-model/src/__tests__/entity-list/repository-list.spec.ts)。
  - 默认 EntityDetail / EntityDialog：页签、表单草稿与保存会话（保存中、失败原因、迟到结果作废）都在详情控制器里；默认 EntityForm 新增三端同名的 `controller` 输入，默认详情把详情控制器的 `form` 交给它，草稿只有一份。详情控制器为此新增 `setTabs`（内容变了回到第一个页签）、`onSave` 返回 `false` 表示没有写入（写入冲突待选：不记错误、保持打开）与 `saveEntityDetail`（给出 saved / invalid / declined / superseded 结局），草稿变化或开新会话时作废上一次的失败原因。从库加载实例、草稿实体、写入守卫与冲突区仍在组件里；EntityDialog 是弹窗外壳（拖拽、八向缩放、全屏），只关闭结果经详情控制器的会话判定。核心用例 [headless-detail-default.spec.ts](../../../packages/rx-model/src/__tests__/entity-detail/headless-detail-default.spec.ts)，三端表单接宿主控制器的用例（如 [React](../../../packages/rx-model-react/src/__tests__/entity-form/entity-form.hosted.spec.tsx)）。
  - 选择模式的勾选跨筛选与排序保留，与改用控制器之前一致：列表控制器新增 `retainSelection`（缺省仍是换查询即清空），默认列表打开它，换筛选或排序不清掉已选的 id，确认时输出当前列表里勾选的实体。核心用例 [headless-live.spec.ts](../../../packages/rx-model/src/__tests__/entity-list/headless-live.spec.ts) 与 [repository-list.spec.ts](../../../packages/rx-model/src/__tests__/entity-list/repository-list.spec.ts)，三端默认列表各一条「换筛选条件不清空已勾选的项」（如 [React](../../../packages/rx-model-react/src/__tests__/entity-list/entity-list.real.spec.tsx)）。
  - 修复（唯一保留的行为变化）：在详情弹窗里点保存后、落库完成前继续改草稿。原行为：保存照常收尾，弹窗关闭，落库的是点保存那一刻的内容，之后的输入随弹窗一起丢掉。新行为：这次保存仍然落库，但会话作废，弹窗保持打开并保留新输入，不发保存成功的事件，用户可以再保存一次。
  - 弹窗外壳的拖动、缩放与全屏（单元）：三端 `entity-dialog.real.spec`（Angular 的 `entity-dialog.real.spec.ts`、React 的 `entity-dialog.real.spec.tsx`、Vue 的 `entity-dialog.real.spec.ts`）都覆盖：按住标题栏拖动整个弹窗、松开后不再跟随（Angular 走 `CdkDrag` + `cdkDragHandle`，断言面板的 `transform`；React / Vue 断言 `left` / `top`），拖动限制在视口内；四边与四角共八个手柄各拉一次，面板尺寸与起点用桩值（happy-dom 不排版），断言宽高与起点的实际增量，最小尺寸下限另有用例；拖动、缩放后全屏再还原，回到全屏前的位置与尺寸；全屏时拖动与缩放都不生效；关闭输出关闭请求并关掉弹窗。
  - 修复（Angular）：拖动过的弹窗全屏再还原会跳回拖动前的位置。全屏时把 `CdkDrag` 的位移清零，还原只恢复了 `left` / `top` 与宽高，没有放回位移；React / Vue 还原的是 `left` / `top`，没有这个问题。现在全屏前记下 `getFreeDragPosition()`，还原时放回。Angular 单测与下面的 e2e 在修复前都是红的，修复后转绿；React / Vue 的同一用例本来就通过。
  - 弹窗与选择模式（生产构建 e2e）：三端同一份 [entity-default-ui.spec.ts](../../../apps/dev-rx-react-e2e/src/entity-default-ui.spec.ts)（登记在 `scripts/audit/e2e-spec-copies.mjs`）。默认详情弹窗：拖下边缘缩短、按住标题栏移动、拉左上角放大，每一步按包围盒核对位置与尺寸；全屏铺满视口，退出全屏回到全屏前的位置与尺寸；Esc 关闭。默认列表的选择模式（演示应用实体列表页带 `?mode=select`，确认后在页面上列出所选实体的 id）：勾选一条，再换筛选条件把它筛掉，「已选」计数不变；换回能命中它的条件，它仍勾着；「确认添加」输出的正是这一条。复验：`pnpm nx run dev-rx-angular-e2e:e2e -- entity-default-ui`，React / Vue 同理。Angular 跑在 `dev-rx-angular:build:production` 与 `e2e-static-server` 上，React / Vue 跑 `vite preview`。
  - 默认主题：`pnpm audit:default-theme`（[default-theme-classes.mjs](../../../scripts/audit/default-theme-classes.mjs)）把三端绑定包里默认组件的类名（模板与源码，按多重集）、各包样式表与 Vue `<style>` 块、表格主题 [`table-theme.ts`](../../../packages/rx-model/src/entity-table/vtable/table-theme.ts) 与本故事开工前 main 上的提交 `6388f7c4` 逐文件比较（`node scripts/audit/default-theme-classes.mjs --base 6388f7c4`；合入之后 `pnpm audit:default-theme` 缺省的 `git merge-base main HEAD` 就是自身，复验要带这个固定基准），报告没有改动并以 0 退出；有增减的类名或改动的样式会逐文件列出并以 1 退出。默认组件的可访问性见 AC#19。
  - 复验（单元与 CI）：`pnpm nx run-many -t lint typecheck test build --projects=rx-model,rx-model-angular,rx-model-react,rx-model-vue`。三端默认组件的真实组件用例（`entity-list.real.spec`、`entity-detail.*.spec`、表单的 `entity-form.*.spec` 与 Angular 的 `rx-entity-form-angular.real.spec.ts`、`entity-dialog.real.spec`、`headless-*.real.spec`）只有新增用例与导入调整，原有断言没有改；`pnpm audit:api-surface` 只有新增导出。[PR #12 的 CI](https://github.com/aiao-io/aiao/actions/runs/50478568411)（提交 15c6cafe）：`ci / e2e (angular)`、`ci / e2e (react)`、`ci / e2e (vue)` 在生产构建上首次运行即通过，没有 flaky 与重试，其中的 `entity-model.spec.ts`、`entity-model-parity.spec.ts`、`entity-list-keyboard.a11y.spec.ts`、`entity-form-ui-sdk-controls.a11y.spec.ts`、`entity-list-sort.spec.ts`、`headless-entity.spec.ts` 与 `headless-entity.a11y.spec.ts` 相对 main 没有改动；单元测试在 `ci / test (rx-adapter-electron +23)`（`rx-model:test`）、`ci / test (rx-model-angular +25)`（`rx-model-angular:test`、`rx-model-react:test`）与 `ci / test (admin-collaboration +22)`（`rx-model-vue:test`）里通过，`ci / lint + typecheck` 含 `audit:api-surface`。该次运行的 `ci / gate` 只因 `ci / benchmarks` 而红，与本条无关。弹窗外壳的单元用例、Angular 修复与 `entity-default-ui.spec.ts` 在该提交之后加入，按上面的命令在本地复跑通过（e2e 跑在三端生产构建上）。
- **AC#18**：三个最小示例在 [scripts/examples/headless-ui/](../../../scripts/examples/headless-ui/)：React（JSX）、Vue（渲染函数，不需要 SFC 编译）、Angular（JIT，组件输入输出用装饰器）各一个入口，共用一份普通 CSS 与内存数据源；数据源的筛选与排序用 `@aiao/rx` 的 `isEntityMatchWhere` / `calculateOrderBy`，与 SQL 适配器同一套查询语义。发布消费门禁的 `model-headless` 组合（[headless-ui-examples.mjs](../../../scripts/audit/headless-ui-examples.mjs)，复验：`pnpm nx run @aiao/source:release-consumers -- --combo=model-headless`）在 npm 与 pnpm 各装一次真实 tgz 的消费者里：消费端 `tsc` 检查三个示例源码，esbuild 打成浏览器产物且依赖闭包不含图标库、输入控件库与 VTable，再在 Chromium 里逐个走完同一场景：空标题提交被拒、焦点落到出错控件、错误关联到控件；新建一篇；把条件换成「浏览量 >= 25」后筛出两行；在详情弹窗里改标题保存后列表更新；页面只有示例自己的样式表、axe 零违规、没有页面错误。查询输出与默认查询构建器对同样编辑的输出一致（默认构建器与示例用的是同一个控制器和同一组联动函数，门禁断言输出为 `{"combinator":"and","rules":[{"field":"views","operator":">=","value":25}]}`）。CI 的 extras job 为此装上 chromium。
- **AC#21**：[接入文档](../../../website/docs/entity-model/headless.md)（及英文版）给出：三框架等价用法与「三框架对照」表；表单、查询构建器、列表、详情、弹窗的状态 / 动作 / 事件契约（含联动、拖放、错误定位、关系页签、撤销 / 重做与手动排序、未保存输入、列表取数时机）；样式与依赖要求（headless 入口独立构建、VTable 可选 peer、默认组件的样式接线链到[样式接入](../../../website/docs/entity-model/styling.md)）；库与消费方的可访问性接线分工；分四步的渐进迁移，并指向无管线的最小示例与仓外验证命令。

## 技术笔记

- 优先复用已公开的 `createQueryBuilderService()` 与 [`buildFormFields`](../../../packages/rx-model/src/entity-form/form-fields.ts)、[`validateForm`](../../../packages/rx-model/src/entity-form/form-validation.ts)、[`QueryBuilderService`](../../../packages/rx-model/src/query-builder/services/query-builder.service.ts) 等框架无关逻辑；不再创建第二套解析、校验或查询引擎。
- headless 入口必须能够被独立消费。新增子路径、可选 peer 或拆分展示适配的具体方式在实现计划中确定，以安装隔离和构建依赖图验证 AC#13，不能只依靠 tree shaking 推断依赖已隔离。
- 三框架共享状态与动作契约，各自采用惯用的响应性和销毁机制；具体 hook、composable、注入函数或指令名称在 API 设计时确定。
- 默认组件作为同一逻辑的消费方；通用交互所需的 DOM 绑定放在适当的框架/展示层，框架无关核心保持无 DOM。自定义第三方控件按文档对接自己的键盘和焦点实现。
- 每阶段先写可失败的契约用例，再接入默认组件并完成回归。阶段 D 的独立消费验证使用公开构建产物，避免源码路径别名掩盖导出或 peer 依赖问题。
- 本故事是 packages 的通用能力，独立于后台工作台或 P2P 领域交付；涉及候选领域时继续遵守 [AGENTS.md](../../../AGENTS.md) 的领域与公共包统一评审、验证要求。

## 实现文件

以下是预计涉及范围，表示待实现职责，不表示功能已经交付。

| 阶段 | 路径                                              | 预计职责                                       |
| ---- | ------------------------------------------------- | ---------------------------------------------- |
| A～C | `packages/rx-model/`                              | 共享 headless 契约与领域状态转换、展示依赖边界 |
| A～C | `packages/rx-model-angular/`                      | Angular 绑定及默认组件复用                     |
| A～C | `packages/rx-model-react/`                        | React 绑定及默认组件复用                       |
| A～C | `packages/rx-model-vue/`                          | Vue 绑定及默认组件复用                         |
| A～D | 各包现有测试目录及公开包消费验证                  | 状态契约、三端对拍、生命周期、兼容性和依赖隔离 |
| D    | `apps/dev-rx-{angular,react,vue}/` 或独立消费夹具 | 自定义展示与默认 UI 两种路径的验证             |
| D    | `website/docs/entity-model/` 及相关包 README      | 接入说明与迁移指南                             |

## References

- [UI 组件与开发者工具 Epic](../../epics/epic-003-ui-developer-tools.md)
- [需求写作与状态约定](../../CONVENTIONS.md)
- [三框架 API 对称检查](../../../.agents/skills/tri-framework-check/SKILL.md)
- [US-528 模型驱动后台独立消费示例](../domain/US-528-admin-consumer-example.md)：可复用本故事的 headless 接入能力，本故事不以其立项为前置。
