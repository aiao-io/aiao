# rx-model-vue

## Headless 绑定

没有默认展示层时，从 `@aiao/rx-model-vue/headless` 使用共享控制器：

```ts
import { useEntityForm } from '@aiao/rx-model-vue/headless';

const { controller, snapshot } = useEntityForm({ fields, data, mode: 'edit' });
controller.setField('title', value);
```

`snapshot` 是响应式 ref；传入响应式选项以跟随输入变化，组件卸载时自动清理订阅。字段、模式与关系候选更新保留未提交草稿，内容变化的 `data` / `entity` 才重置输入。只使用 headless 入口不需要 VTable 或 Tailwind。

列表切换查询、排序或页码后调用 `refresh()` 执行数据源，过期请求不会回写。批量删除可能部分成功并以 `AggregateError.errors` 报告失败项；详情保存拒绝重复调用，取消/关闭或输入切换后的迟到结果不会覆盖新会话。默认 QueryBuilder、列表和详情尚未全部复用新控制器，headless 历史/手动排序与完整独立 UI 示例仍待完成。

[`@aiao/rx-model`](/api/rx-model/README.md) 的 Vue 组件层：元数据驱动的实体列表、详情、表单、对话框、可编辑表格与查询构建器。

## 安装

```bash
pnpm add @aiao/rx @aiao/rx-vue @aiao/rx-model @aiao/rx-model-vue @aiao/rx-plugin-history vue rxjs @visactor/vtable @lucide/vue
```

## 用法

```vue
<script lang="ts" setup>
import { EntityList } from '@aiao/rx-model-vue';
</script>

<template>
  <EntityList name="Todo" namespace="public" />
</template>
```

自定义控件可从 `@aiao/rx-model-vue/headless` 使用 `useEntityForm`、`useQueryBuilder`、`useEntityList`、`useEntityDetail`、`useEntityDialog` 和 `useQueryTable`。这些 composable 返回共享 `controller` 与 `snapshot`，在组件卸载时清理订阅，不要求 Tailwind、daisyUI 或 VTable。

## 样式

组件的 scoped 样式（对话框 / 表格 / 拖拽指示等）打包在 `dist/index.css`，引入一次即可：

```ts
import '@aiao/rx-model-vue/index.css';
```

模板使用 daisyUI 工具类（`btn` / `tabs` / `menu` / `fieldset` 等），
由消费方在 Tailwind 入口引入本库的扫描注册文件：

```css
@import '@aiao/rx-model-vue/tailwind.css';
```

AiaoRx Model Vue - Vue 平台的 AiaoRx 实体组件库
提供实体详情、对话框、表单、列表、表格等 Vue 组件

## Classes

| Class                                                                                 | Description                                                                                                                                   |
| ------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| [CellTooltipManager](/api/rx-model-vue/classes/CellTooltipManager.md)                 | 单元格错误 tooltip 生命周期管理                                                                                                               |
| [DateEditor](/api/rx-model-vue/classes/DateEditor.md)                                 | 日期 / 时间单元格编辑器                                                                                                                       |
| [EntityDetailController](/api/rx-model-vue/classes/EntityDetailController.md)         | 详情页的 Tab、草稿、保存与取消状态。                                                                                                          |
| [EntityDialogController](/api/rx-model-vue/classes/EntityDialogController.md)         | 连接消费方弹窗外壳的打开、关闭与结果状态。                                                                                                    |
| [EntityDirtyTracker](/api/rx-model-vue/classes/EntityDirtyTracker.md)                 | 「有没有未保存输入」的汇总状态。                                                                                                              |
| [EntityFormController](/api/rx-model-vue/classes/EntityFormController.md)             | 表单的共享状态和动作。                                                                                                                        |
| [EntityListController](/api/rx-model-vue/classes/EntityListController.md)             | 列表筛选、分页、选择与数据状态的共享控制器。                                                                                                  |
| [EntityRowNavigator](/api/rx-model-vue/classes/EntityRowNavigator.md)                 | 行级键盘入口：只渲染当前行的无障碍 DOM，与表格记录同步。                                                                                      |
| [EntityWriteGuard](/api/rx-model-vue/classes/EntityWriteGuard.md)                     | 一个表单会话的写入守卫                                                                                                                        |
| [EnumEditor](/api/rx-model-vue/classes/EnumEditor.md)                                 | 枚举下拉选择编辑器                                                                                                                            |
| [GlobalOverlayEditor](/api/rx-model-vue/classes/GlobalOverlayEditor.md)               | 全局浮层列表编辑器抽象基类                                                                                                                    |
| [~~IconListEditor~~](/api/rx-model-vue/classes/IconListEditor.md)                     | 支持图标 + 文字的单选列表编辑器                                                                                                               |
| [JsonEditor](/api/rx-model-vue/classes/JsonEditor.md)                                 | JSON / KeyValue 编辑器                                                                                                                        |
| [KeyValueEditor](/api/rx-model-vue/classes/KeyValueEditor.md)                         | KeyValue（`Record<string, unknown>`）editor — Schema mode only                                                                                |
| [ListViewSettingsController](/api/rx-model-vue/classes/ListViewSettingsController.md) | 三框架共用的列表配置弹层定位、指针拖拽与键盘重排。                                                                                            |
| [ModelEditorI18n](/api/rx-model-vue/classes/ModelEditorI18n.md)                       | 管理已打开 DOM 编辑器的翻译与订阅。                                                                                                           |
| [MultiSelectEditor](/api/rx-model-vue/classes/MultiSelectEditor.md)                   | VTable 自定义多选编辑器                                                                                                                       |
| [NumberEditor](/api/rx-model-vue/classes/NumberEditor.md)                             | 数字输入编辑器                                                                                                                                |
| [OperatorRegistry](/api/rx-model-vue/classes/OperatorRegistry.md)                     | 操作符注册表服务 管理可用操作符及其元数据                                                                                                     |
| [QueryBuilderController](/api/rx-model-vue/classes/QueryBuilderController.md)         | 对现有 QueryBuilderService 的无 UI 外观包装。                                                                                                 |
| [QueryBuilderService](/api/rx-model-vue/classes/QueryBuilderService.md)               | QueryBuilder 核心服务 基于 RxJS 的响应式状态管理                                                                                              |
| [QueryConverter](/api/rx-model-vue/classes/QueryConverter.md)                         | Query 转换服务 负责 QueryBuilder 状态与 AiaoRx Query 之间的双向转换                                                                           |
| [QueryDragDropHandler](/api/rx-model-vue/classes/QueryDragDropHandler.md)             | 拖拽状态机：记录被拖项、目标项与放置模式，`drop` 时调用移动函数并复位。                                                                       |
| [QueryTableController](/api/rx-model-vue/classes/QueryTableController.md)             | QueryTable 的查询、分页、排序、选择状态；渲染可由消费方完全接管。                                                                             |
| [RelationEditor](/api/rx-model-vue/classes/RelationEditor.md)                         | 关系字段搜索下拉编辑器（oneToOne / manyToOne）                                                                                                |
| [SafeListEditor](/api/rx-model-vue/classes/SafeListEditor.md)                         | Workaround for VTable `ListEditor` bug: `onEnd` throws TypeError when `element.parentNode` is null during keyboard-triggered cell navigation. |
| [SchemaParser](/api/rx-model-vue/classes/SchemaParser.md)                             | Schema 解析服务 负责将 AiaoRx EntityMetadata 转换为 QueryBuilder 可用的字段元数据                                                             |
| [TableClipboardManager](/api/rx-model-vue/classes/TableClipboardManager.md)           | 内部剪贴板管理器 — 封装系统剪贴板 API 交互 + 内部备份                                                                                         |
| [TagsEditor](/api/rx-model-vue/classes/TagsEditor.md)                                 | 标签（数组）输入编辑器                                                                                                                        |
| [TreeItemDirective](/api/rx-model-vue/classes/TreeItemDirective.md)                   | 树节点高亮指令（Angular 侧 CDK `TreeItemDirective` / React 侧同名类的 Vue 等价物）。                                                          |
| [ValidationService](/api/rx-model-vue/classes/ValidationService.md)                   | 校验服务 负责验证 QueryBuilder 规则和值                                                                                                       |

## Interfaces

| Interface                                                                                              | Description                                                                                              |
| ------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| [AiaoRxQueryOutput](/api/rx-model-vue/interfaces/AiaoRxQueryOutput.md)                                 | AiaoRx 查询输出格式（对齐 Angular 侧 `AiaoRxQueryOutput`）。                                             |
| [BatchChangeItem](/api/rx-model-vue/interfaces/BatchChangeItem.md)                                     | 批量变更项                                                                                               |
| [BuildEditableColumnsOptions](/api/rx-model-vue/interfaces/BuildEditableColumnsOptions.md)             | 构建可编辑列的选项                                                                                       |
| [CellChangeEvent](/api/rx-model-vue/interfaces/CellChangeEvent.md)                                     | 单元格变更事件                                                                                           |
| [ClipboardCell](/api/rx-model-vue/interfaces/ClipboardCell.md)                                         | 单个单元格的剪贴板快照                                                                                   |
| [CreateCapability](/api/rx-model-vue/interfaces/CreateCapability.md)                                   | 一条待建的行能不能新建，不能时的原因                                                                     |
| [CSSVariables](/api/rx-model-vue/interfaces/CSSVariables.md)                                           | daisyUI 主题 CSS 变量集合                                                                                |
| [DateFieldParts](/api/rx-model-vue/interfaces/DateFieldParts.md)                                       | 日期控件的两段值。                                                                                       |
| [DetailFormTab](/api/rx-model-vue/interfaces/DetailFormTab.md)                                         | 表单标签配置（展示实体的基本信息表单）                                                                   |
| [DetailTabBase](/api/rx-model-vue/interfaces/DetailTabBase.md)                                         | 详情页标签基础配置                                                                                       |
| [DetailTableTab](/api/rx-model-vue/interfaces/DetailTableTab.md)                                       | 表格标签配置（展示关联实体的关系数据）                                                                   |
| [EntityCapabilities](/api/rx-model-vue/interfaces/EntityCapabilities.md)                               | 实体在公开写入口上允许的界面操作                                                                         |
| [EntityCapabilityContext](/api/rx-model-vue/interfaces/EntityCapabilityContext.md)                     | [deriveEntityCapabilities](/api/rx-model-vue/variables/deriveEntityCapabilities.md) 的实例侧上下文。     |
| [EntityDetailControllerOptions](/api/rx-model-vue/interfaces/EntityDetailControllerOptions.md)         | 详情表单输入及初始 Tab 与打开状态。                                                                      |
| [EntityDetailDialogData](/api/rx-model-vue/interfaces/EntityDetailDialogData.md)                       | 详情对话框传入的数据结构（对齐 Angular 侧 CDK Dialog 的 `EntityDetailDialogData`）。                     |
| [EntityDetailSnapshot](/api/rx-model-vue/interfaces/EntityDetailSnapshot.md)                           | 详情页模式、Tab、表单草稿和保存生命周期快照。                                                            |
| [EntityDialogControllerOptions](/api/rx-model-vue/interfaces/EntityDialogControllerOptions.md)         | 对话框初始数据及打开状态。                                                                               |
| [EntityDialogSnapshot](/api/rx-model-vue/interfaces/EntityDialogSnapshot.md)                           | 无弹窗实现依赖的对话框生命周期状态。                                                                     |
| [EntityFieldConfig](/api/rx-model-vue/interfaces/EntityFieldConfig.md)                                 | 实体字段配置                                                                                             |
| [EntityFormControllerOptions](/api/rx-model-vue/interfaces/EntityFormControllerOptions.md)             | 创建 headless 表单所需的输入。                                                                           |
| [EntityFormData](/api/rx-model-vue/interfaces/EntityFormData.md)                                       | 表单数据（字段名到字段值的映射）                                                                         |
| [EntityFormFieldSnapshot](/api/rx-model-vue/interfaces/EntityFormFieldSnapshot.md)                     | 单个字段的配置、当前值、错误与展示状态。                                                                 |
| [EntityFormSnapshot](/api/rx-model-vue/interfaces/EntityFormSnapshot.md)                               | 表单状态快照，消费方可以直接映射到自己的控件。                                                           |
| [EntityListControllerOptions](/api/rx-model-vue/interfaces/EntityListControllerOptions.md)             | 列表初始状态、查询数据源与持久化动作。                                                                   |
| [EntityListLoadContext](/api/rx-model-vue/interfaces/EntityListLoadContext.md)                         | 查询数据源收到的请求上下文。                                                                             |
| [EntityListLoadResult](/api/rx-model-vue/interfaces/EntityListLoadResult.md)                           | 列表查询结果。                                                                                           |
| [EntityListSnapshot](/api/rx-model-vue/interfaces/EntityListSnapshot.md)                               | 当前查询、分页、选择、记录及能力约束的列表快照。                                                         |
| [EntityRowNavigatorOptions](/api/rx-model-vue/interfaces/EntityRowNavigatorOptions.md)                 | [createEntityRowNavigator](/api/rx-model-vue/functions/createEntityRowNavigator.md) 的选项。             |
| [EntityTableConfig](/api/rx-model-vue/interfaces/EntityTableConfig.md)                                 | 表格配置                                                                                                 |
| [EntityTableHandle](/api/rx-model-vue/interfaces/EntityTableHandle.md)                                 | 实体表格的命令面：三端 `EntityTable` 组件对外暴露的同一组命令。                                          |
| [EntityTableRecord](/api/rx-model-vue/interfaces/EntityTableRecord.md)                                 | 通用实体表记录基础接口                                                                                   |
| [EntityWriteConflictField](/api/rx-model-vue/interfaces/EntityWriteConflictField.md)                   | 冲突区里一个字段的呈现                                                                                   |
| [EntityWriteConflictView](/api/rx-model-vue/interfaces/EntityWriteConflictView.md)                     | 冲突区的整体呈现                                                                                         |
| [EnumItem](/api/rx-model-vue/interfaces/EnumItem.md)                                                   | 枚举选项配置                                                                                             |
| [FieldExtractorConfig](/api/rx-model-vue/interfaces/FieldExtractorConfig.md)                           | 字段提取器配置                                                                                           |
| [FieldMetadata](/api/rx-model-vue/interfaces/FieldMetadata.md)                                         | 字段元数据                                                                                               |
| [FieldTreeNode](/api/rx-model-vue/interfaces/FieldTreeNode.md)                                         | 字段树节点（用于 CascadeSelect）                                                                         |
| [FieldTreeViewItem](/api/rx-model-vue/interfaces/FieldTreeViewItem.md)                                 | 树选择器的渲染节点，区分字段路径相同的分支和存在性条件。                                                 |
| [FieldValidationError](/api/rx-model-vue/interfaces/FieldValidationError.md)                           | 字段校验错误                                                                                             |
| [FormFieldChangeEvent](/api/rx-model-vue/interfaces/FormFieldChangeEvent.md)                           | 表单字段值变更事件                                                                                       |
| [FormFieldConfig](/api/rx-model-vue/interfaces/FormFieldConfig.md)                                     | 表单字段配置                                                                                             |
| [FormFieldValidationError](/api/rx-model-vue/interfaces/FormFieldValidationError.md)                   | 表单字段校验错误                                                                                         |
| [FormValidationResult](/api/rx-model-vue/interfaces/FormValidationResult.md)                           | 表单校验结果                                                                                             |
| [HeaderPositionChange](/api/rx-model-vue/interfaces/HeaderPositionChange.md)                           | VTable `change_header_position` 事件参数中本模块用到的部分                                               |
| [HeaderSortClick](/api/rx-model-vue/interfaces/HeaderSortClick.md)                                     | 列头排序点击时 VTable 交出的状态                                                                         |
| [~~IconLabeledItem~~](/api/rx-model-vue/interfaces/IconLabeledItem.md)                                 | 带图标的列表条目                                                                                         |
| [KeyboardHandlerContext](/api/rx-model-vue/interfaces/KeyboardHandlerContext.md)                       | 键盘处理上下文 — 由组件提供回调                                                                          |
| [KeyValueSchemaEntry](/api/rx-model-vue/interfaces/KeyValueSchemaEntry.md)                             | 键值类型字段中单个键的 Schema 配置                                                                       |
| [KVSchemaEntry](/api/rx-model-vue/interfaces/KVSchemaEntry.md)                                         | keyValue 模式中单个键的属性描述                                                                          |
| [ListFixedQuery](/api/rx-model-vue/interfaces/ListFixedQuery.md)                                       | 列表的固定查询（详情页关系标签传入），结构同查询构建器的规则组                                           |
| [ListReorderState](/api/rx-model-vue/interfaces/ListReorderState.md)                                   | 判定列表能否拖拽排序时用到的列表状态                                                                     |
| [ListViewField](/api/rx-model-vue/interfaces/ListViewField.md)                                         | 可配置的数据字段及查询能力。                                                                             |
| [ListViewSettingsControllerOptions](/api/rx-model-vue/interfaces/ListViewSettingsControllerOptions.md) | 列表配置交互控制器使用的字段顺序与重排回调。                                                             |
| [ListViewState](/api/rx-model-vue/interfaces/ListViewState.md)                                         | 实体列表的字段配置、查询排序与单字段分组。                                                               |
| [ModelI18n](/api/rx-model-vue/interfaces/ModelI18n.md)                                                 | 组件消费的翻译运行时。                                                                                   |
| [ModelInfo](/api/rx-model-vue/interfaces/ModelInfo.md)                                                 | 模型信息接口                                                                                             |
| [MultiSelectOption](/api/rx-model-vue/interfaces/MultiSelectOption.md)                                 | 多选选项：id + 显示名 + 可选色点 / 禁用                                                                  |
| [NumberEditorOptions](/api/rx-model-vue/interfaces/NumberEditorOptions.md)                             | 数字编辑器的可选行为配置                                                                                 |
| [OperatorDefinition](/api/rx-model-vue/interfaces/OperatorDefinition.md)                               | 操作符定义 包含操作符的元数据和约束                                                                      |
| [OperatorRegistryOptions](/api/rx-model-vue/interfaces/OperatorRegistryOptions.md)                     | 操作符注册表选项                                                                                         |
| [PendingWrite](/api/rx-model-vue/interfaces/PendingWrite.md)                                           | 剪贴板/批量写入的待提交操作                                                                              |
| [PropertyColumnConfig](/api/rx-model-vue/interfaces/PropertyColumnConfig.md)                           | 构建属性列所需的配置                                                                                     |
| [QueryBuilderConfig](/api/rx-model-vue/interfaces/QueryBuilderConfig.md)                               | 查询构建器配置                                                                                           |
| [QueryBuilderControllerOptions](/api/rx-model-vue/interfaces/QueryBuilderControllerOptions.md)         | 创建查询状态机的选项。                                                                                   |
| [QueryBuilderRuleGroup](/api/rx-model-vue/interfaces/QueryBuilderRuleGroup.md)                         | 规则组（复用 AiaoRx RuleGroup 类型 + UI 元数据）                                                         |
| [QueryBuilderServiceOptions](/api/rx-model-vue/interfaces/QueryBuilderServiceOptions.md)               | QueryBuilderService 选项                                                                                 |
| [QueryBuilderSnapshot](/api/rx-model-vue/interfaces/QueryBuilderSnapshot.md)                           | 查询构建器快照。                                                                                         |
| [QueryBuilderState](/api/rx-model-vue/interfaces/QueryBuilderState.md)                                 | 查询构建器状态（简化版本，只包含必要字段）                                                               |
| [QueryBuilderTheme](/api/rx-model-vue/interfaces/QueryBuilderTheme.md)                                 | QueryBuilder 主题接口（对齐 Angular 侧的 `QueryBuilderTheme`）。                                         |
| [QueryConverterOptions](/api/rx-model-vue/interfaces/QueryConverterOptions.md)                         | 转换选项                                                                                                 |
| [QueryDragDropState](/api/rx-model-vue/interfaces/QueryDragDropState.md)                               | 拖拽状态                                                                                                 |
| [QueryExample](/api/rx-model-vue/interfaces/QueryExample.md)                                           | 查询示例接口                                                                                             |
| [QueryTableControllerOptions](/api/rx-model-vue/interfaces/QueryTableControllerOptions.md)             | 查询表格的初始列表状态及数据源动作。                                                                     |
| [QueryTableSnapshot](/api/rx-model-vue/interfaces/QueryTableSnapshot.md)                               | 查询表格复用列表状态的无渲染快照。                                                                       |
| [RelatedEntityItem](/api/rx-model-vue/interfaces/RelatedEntityItem.md)                                 | 关联实体条目                                                                                             |
| [RelatedEntityProvider](/api/rx-model-vue/interfaces/RelatedEntityProvider.md)                         | 关联实体数据提供者                                                                                       |
| [RelationFieldActionContext](/api/rx-model-vue/interfaces/RelationFieldActionContext.md)               | 可编辑关联字段的扩展操作上下文。                                                                         |
| [RestoreRowFocusOptions](/api/rx-model-vue/interfaces/RestoreRowFocusOptions.md)                       | [EntityRowNavigator.restoreFocus](/api/rx-model-vue/classes/EntityRowNavigator.md#restorefocus) 的选项。 |
| [RowCapabilities](/api/rx-model-vue/interfaces/RowCapabilities.md)                                     | 一行能不能编辑、能不能删除，不能时的原因                                                                 |
| [RowDeleteEvent](/api/rx-model-vue/interfaces/RowDeleteEvent.md)                                       | 行删除事件                                                                                               |
| [RowMoveCommitHooks](/api/rx-model-vue/interfaces/RowMoveCommitHooks.md)                               | 行拖放落库时与界面交互的钩子                                                                             |
| [RowMoveEvent](/api/rx-model-vue/interfaces/RowMoveEvent.md)                                           | 单行拖放的结果：被拖行与它落点前后的邻居                                                                 |
| [RowReorderEvent](/api/rx-model-vue/interfaces/RowReorderEvent.md)                                     | 行重排事件                                                                                               |
| [SchemaInfo](/api/rx-model-vue/interfaces/SchemaInfo.md)                                               | Schema 信息                                                                                              |
| [SchemaParserOptions](/api/rx-model-vue/interfaces/SchemaParserOptions.md)                             | 解析器配置选项                                                                                           |
| [UIRule](/api/rx-model-vue/interfaces/UIRule.md)                                                       | UI 规则（宽松类型，用于查询构建器组件内部）                                                              |
| [UIRuleGroup](/api/rx-model-vue/interfaces/UIRuleGroup.md)                                             | UI 规则组（宽松类型）                                                                                    |
| [UseEntityDetailResult](/api/rx-model-vue/interfaces/UseEntityDetailResult.md)                         | UseEntityDetailResult 的控制器与响应式快照。                                                             |
| [UseEntityDialogResult](/api/rx-model-vue/interfaces/UseEntityDialogResult.md)                         | UseEntityDialogResult 的控制器与响应式快照。                                                             |
| [UseEntityFormResult](/api/rx-model-vue/interfaces/UseEntityFormResult.md)                             | UseEntityFormResult 的控制器与响应式快照。                                                               |
| [UseEntityListResult](/api/rx-model-vue/interfaces/UseEntityListResult.md)                             | UseEntityListResult 的控制器与响应式快照。                                                               |
| [UseQueryBuilderResult](/api/rx-model-vue/interfaces/UseQueryBuilderResult.md)                         | UseQueryBuilderResult 的控制器与响应式快照。                                                             |
| [UseQueryTableResult](/api/rx-model-vue/interfaces/UseQueryTableResult.md)                             | UseQueryTableResult 的控制器与响应式快照。                                                               |
| [ValidationContext](/api/rx-model-vue/interfaces/ValidationContext.md)                                 | 验证上下文                                                                                               |
| [ValidationError](/api/rx-model-vue/interfaces/ValidationError.md)                                     | 验证错误项                                                                                               |
| [ValidationResult](/api/rx-model-vue/interfaces/ValidationResult.md)                                   | 验证结果                                                                                                 |
| [ValidationRule](/api/rx-model-vue/interfaces/ValidationRule.md)                                       | 验证规则                                                                                                 |
| [ValidationServiceOptions](/api/rx-model-vue/interfaces/ValidationServiceOptions.md)                   | 校验服务选项                                                                                             |

## Type Aliases

| Type Alias                                                                                   | Description                                                                                                                    |
| -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| [CapabilityDeniedReason](/api/rx-model-vue/type-aliases/CapabilityDeniedReason.md)           | 某个操作在界面上不可用的原因                                                                                                   |
| [ClipboardContent](/api/rx-model-vue/type-aliases/ClipboardContent.md)                       | 剪贴板内容：行优先二维数组 `[rowOffset][colOffset]`                                                                            |
| [DateFieldDisplay](/api/rx-model-vue/type-aliases/DateFieldDisplay.md)                       | 日期字段的显示方式：只显示日历日、只显示时刻，或日期加时刻。                                                                   |
| [DetailTab](/api/rx-model-vue/type-aliases/DetailTab.md)                                     | 详情页标签配置                                                                                                                 |
| [DetailTabType](/api/rx-model-vue/type-aliases/DetailTabType.md)                             | 详情页标签类型                                                                                                                 |
| [EntityDirtyListener](/api/rx-model-vue/type-aliases/EntityDirtyListener.md)                 | 未保存输入状态的监听：`dirty` 为 true 表示有未保存输入。                                                                       |
| [EntityFieldType](/api/rx-model-vue/type-aliases/EntityFieldType.md)                         | 实体字段类型                                                                                                                   |
| [EntityFormEvent](/api/rx-model-vue/type-aliases/EntityFormEvent.md)                         | 表单状态变化原因。                                                                                                             |
| [EntityFormSubmitResult](/api/rx-model-vue/type-aliases/EntityFormSubmitResult.md)           | 表单提交结果。                                                                                                                 |
| [EntityFormValidationEvent](/api/rx-model-vue/type-aliases/EntityFormValidationEvent.md)     | 校验完成（包括校验通过）的事件。                                                                                               |
| [EntityInstance](/api/rx-model-vue/type-aliases/EntityInstance.md)                           | AiaoRx 实体实例（用于 CRUD 操作）。                                                                                            |
| [EntityListEvent](/api/rx-model-vue/type-aliases/EntityListEvent.md)                         | 列表动作或数据源推进状态时发出的事件。                                                                                         |
| [EntityListInput](/api/rx-model-vue/type-aliases/EntityListInput.md)                         | 列表可随宿主更新的输入，经 `syncInput` 同步；`load` 与写入回调只在构造时读取。                                                 |
| [EntityRowAction](/api/rx-model-vue/type-aliases/EntityRowAction.md)                         | 行内操作：查看（打开详情）与删除，名字与画布图标 `view-action` / `delete-action` 一一对应。                                    |
| [EntityRowActionIcon](/api/rx-model-vue/type-aliases/EntityRowActionIcon.md)                 | 行内操作触发时交出的画布图标名（与指针点图标同名）。                                                                           |
| [EntityWriteBlockedReason](/api/rx-model-vue/type-aliases/EntityWriteBlockedReason.md)       | 整个实体的写入口都关着、要告诉用户为什么时的原因                                                                               |
| [EntityWriteConflictChoice](/api/rx-model-vue/type-aliases/EntityWriteConflictChoice.md)     | 冲突字段上的选择：`current` 保留库里此刻的值，`mine` 使用我的修改                                                              |
| [EntityWriteOutcome](/api/rx-model-vue/type-aliases/EntityWriteOutcome.md)                   | 一次保存的结局                                                                                                                 |
| [FilterQuery](/api/rx-model-vue/type-aliases/FilterQuery.md)                                 | 筛选查询结构（与用户筛选条件做 AND 合并）。                                                                                    |
| [FormMode](/api/rx-model-vue/type-aliases/FormMode.md)                                       | 表单模式                                                                                                                       |
| [IconData](/api/rx-model-vue/type-aliases/IconData.md)                                       | Lucide 图标数据 — [tagName, attributes] 元组数组                                                                               |
| [ManualOrderListMetadata](/api/rx-model-vue/type-aliases/ManualOrderListMetadata.md)         | 列表排序判定需要的实体元数据                                                                                                   |
| [OperatorName](/api/rx-model-vue/type-aliases/OperatorName.md)                               | 所有操作符                                                                                                                     |
| [PropertyType](/api/rx-model-vue/type-aliases/PropertyType.md)                               | 属性类型                                                                                                                       |
| [PropertyTypeString](/api/rx-model-vue/type-aliases/PropertyTypeString.md)                   | 实体属性类型字符串字面量 与 `@aiao/rx` 的 `PropertyType` 枚举值一一对应，另扩展关系类型与计算属性                              |
| [QueryBuilderEvent](/api/rx-model-vue/type-aliases/QueryBuilderEvent.md)                     | 查询状态、字段元数据或校验结果的变更事件。                                                                                     |
| [QueryBuilderOperator](/api/rx-model-vue/type-aliases/QueryBuilderOperator.md)               | 操作符类型（直接复用 AiaoRx 定义）                                                                                             |
| [QueryBuilderRule](/api/rx-model-vue/type-aliases/QueryBuilderRule.md)                       | 查询规则（复用 AiaoRx Rule 类型 + UI 元数据）                                                                                  |
| [QueryDropMode](/api/rx-model-vue/type-aliases/QueryDropMode.md)                             | -                                                                                                                              |
| [QueryTableHandle](/api/rx-model-vue/type-aliases/QueryTableHandle.md)                       | 查询表格的命令面：成员与 [EntityTableHandle](/api/rx-model-vue/interfaces/EntityTableHandle.md) 相同，全部委托给内部实体表格。 |
| [RecordDeletePredicate](/api/rx-model-vue/type-aliases/RecordDeletePredicate.md)             | 判定某一行能否删除；`actionsColumn` 逐行调用                                                                                   |
| [RelatedItemsProviderFactory](/api/rx-model-vue/type-aliases/RelatedItemsProviderFactory.md) | 关联实体候选 provider 工厂：根据外键字段和关联实体名返回 provider 函数                                                         |
| [Rule](/api/rx-model-vue/type-aliases/Rule.md)                                               | 查询规则                                                                                                                       |
| [RuleGroup](/api/rx-model-vue/type-aliases/RuleGroup.md)                                     | 查询规则组（自动计算类型）                                                                                                     |
| [SwitchDisableCallback](/api/rx-model-vue/type-aliases/SwitchDisableCallback.md)             | switch 禁用状态判断回调                                                                                                        |
| [TagsMode](/api/rx-model-vue/type-aliases/TagsMode.md)                                       | 标签编辑器模式：'string' 字符串标签 / 'number' 数字标签                                                                        |
| [UIRuleWithWhere](/api/rx-model-vue/type-aliases/UIRuleWithWhere.md)                         | 带 where 子查询的 UI 规则（exists / notExists 规则的形状）。                                                                   |
| [ValidationGroupInput](/api/rx-model-vue/type-aliases/ValidationGroupInput.md)               | 校验规则组输入（宽松递归结构）                                                                                                 |

## Variables

| Variable                                                                                     | Description                                                                                                      |
| -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| [BUILTIN\_VALIDATION\_RULES](/api/rx-model-vue/variables/BUILTIN_VALIDATION_RULES.md)        | 内置验证规则                                                                                                     |
| [createEntityDetailHeadless](/api/rx-model-vue/variables/createEntityDetailHeadless.md)      | 详情控制器工厂的 headless 别名。                                                                                 |
| [createEntityDialogHeadless](/api/rx-model-vue/variables/createEntityDialogHeadless.md)      | 对话框控制器工厂的 headless 别名。                                                                               |
| [createEntityFormHeadless](/api/rx-model-vue/variables/createEntityFormHeadless.md)          | 与其他框架绑定对齐的工厂别名。                                                                                   |
| [createEntityListHeadless](/api/rx-model-vue/variables/createEntityListHeadless.md)          | 实体列表控制器工厂的 headless 别名。                                                                             |
| [createQueryBuilderHeadless](/api/rx-model-vue/variables/createQueryBuilderHeadless.md)      | 查询构建器控制器工厂的 headless 别名。                                                                           |
| [createQueryTableHeadless](/api/rx-model-vue/variables/createQueryTableHeadless.md)          | 查询表格控制器工厂的 headless 别名。                                                                             |
| [DAISY\_COLORS](/api/rx-model-vue/variables/DAISY_COLORS.md)                                 | daisyUI v5 主题色引用（CSS 变量，主题自适应）                                                                    |
| [DEFAULT\_COLUMN\_SIZES](/api/rx-model-vue/variables/DEFAULT_COLUMN_SIZES.md)                | 各属性类型的默认列宽及最小/最大宽度                                                                              |
| [DEFAULT\_OPERATORS](/api/rx-model-vue/variables/DEFAULT_OPERATORS.md)                       | 默认操作符定义列表                                                                                               |
| [DEFAULT\_QUERY\_BUILDER\_THEME](/api/rx-model-vue/variables/DEFAULT_QUERY_BUILDER_THEME.md) | 默认主题（原生 HTML 实现，对齐 Angular 侧的 `DEFAULT_QUERY_BUILDER_THEME`）。                                    |
| [defaultModelI18n](/api/rx-model-vue/variables/defaultModelI18n.md)                          | 未提供运行时时使用的静态中文目录。                                                                               |
| [DELETE\_COLOR](/api/rx-model-vue/variables/DELETE_COLOR.md)                                 | 删除图标默认颜色                                                                                                 |
| [deriveCreateCapability](/api/rx-model-vue/variables/deriveCreateCapability.md)              | 一条待建的行能不能新建（US-029）                                                                                 |
| [deriveEntityCapabilities](/api/rx-model-vue/variables/deriveEntityCapabilities.md)          | 由实体元数据派生界面能力                                                                                         |
| [deriveRowCapabilities](/api/rx-model-vue/variables/deriveRowCapabilities.md)                | 一行能不能编辑、能不能删除（US-029）                                                                             |
| [deriveWriteBlockedReason](/api/rx-model-vue/variables/deriveWriteBlockedReason.md)          | 整个实体的写入口为什么都关着（US-029 AC#20）：界面据此给出可读的原因                                             |
| [disabledEditorForReadonly](/api/rx-model-vue/variables/disabledEditorForReadonly.md)        | 不可编辑的行：禁用 editor                                                                                        |
| [DISPLAY\_ONLY\_FIELDS](/api/rx-model-vue/variables/DISPLAY_ONLY_FIELDS.md)                  | 仅展示（不可编辑）的系统字段                                                                                     |
| [ENTITY\_TABLE\_CONFIG](/api/rx-model-vue/variables/ENTITY_TABLE_CONFIG.md)                  | 实体表格配置注入键（对齐 Angular 侧的 `ENTITY_TABLE_CONFIG` DI 令牌）。                                          |
| [EntityList](/api/rx-model-vue/variables/EntityList.md)                                      | -                                                                                                                |
| [getCellRecord](/api/rx-model-vue/variables/getCellRecord.md)                                | 通过 VTable 回调参数安全获取当前行记录                                                                           |
| [isReadonly](/api/rx-model-vue/variables/isReadonly.md)                                      | 检查记录是否为只读行                                                                                             |
| [isReadonlyOrAddRow](/api/rx-model-vue/variables/isReadonlyOrAddRow.md)                      | 检查记录是否为只读行或新增模板行                                                                                 |
| [isRecordBaselineChangedError](/api/rx-model-vue/variables/isRecordBaselineChangedError.md)  | 是不是能力插件的「记录基线已变」                                                                                 |
| [isStaleActiveBranchError](/api/rx-model-vue/variables/isStaleActiveBranchError.md)          | 是不是能力插件的「预期分支不符」                                                                                 |
| [modelEnMessages](/api/rx-model-vue/variables/modelEnMessages.md)                            | 组件内置英文目录。                                                                                               |
| [modelMessages](/api/rx-model-vue/variables/modelMessages.md)                                | 随包分发的组件目录，应用可逐条覆盖。                                                                             |
| [modelZhHansMessages](/api/rx-model-vue/variables/modelZhHansMessages.md)                    | 组件内置中文目录，保持已有默认文案。                                                                             |
| [QUERY\_BUILDER\_THEME](/api/rx-model-vue/variables/QUERY_BUILDER_THEME.md)                  | QueryBuilder 主题注入键（对齐 Angular 侧的 `QUERY_BUILDER_THEME` DI 令牌）。                                     |
| [ROW\_SERIES\_COL\_OFFSET](/api/rx-model-vue/variables/ROW_SERIES_COL_OFFSET.md)             | VTable rowSeriesNumber 列占据 col=0，数据列从 col=1 开始。 将 VTable 列索引映射到 columns 数组索引时需减此偏移。 |
| [SKIP\_FIELDS](/api/rx-model-vue/variables/SKIP_FIELDS.md)                                   | 跳过（不显示为独立列）的系统字段                                                                                 |
| [switchDisabledForReadonly](/api/rx-model-vue/variables/switchDisabledForReadonly.md)        | 禁用 switch：只读行不可操作                                                                                      |
| [useEntityDetailHeadless](/api/rx-model-vue/variables/useEntityDetailHeadless.md)            | useEntityDetailHeadless 的等价命名别名。                                                                         |
| [useEntityDialogHeadless](/api/rx-model-vue/variables/useEntityDialogHeadless.md)            | useEntityDialogHeadless 的等价命名别名。                                                                         |
| [useEntityFormHeadless](/api/rx-model-vue/variables/useEntityFormHeadless.md)                | useEntityFormHeadless 的等价命名别名。                                                                           |
| [useEntityListHeadless](/api/rx-model-vue/variables/useEntityListHeadless.md)                | useEntityListHeadless 的等价命名别名。                                                                           |
| [useQueryBuilderHeadless](/api/rx-model-vue/variables/useQueryBuilderHeadless.md)            | useQueryBuilderHeadless 的等价命名别名。                                                                         |
| [useQueryTableHeadless](/api/rx-model-vue/variables/useQueryTableHeadless.md)                | useQueryTableHeadless 的等价命名别名。                                                                           |
| [UUID\_RE](/api/rx-model-vue/variables/UUID_RE.md)                                           | UUID 字符串格式校验正则（不区分大小写）                                                                          |

## Functions

| Function                                                                                                | Description                                                                                                                                                                                                                                                       |
| ------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [\_resetEditorRegistry](/api/rx-model-vue/functions/resetEditorRegistry.md)                             | 重置编辑器注册状态（仅供测试使用）                                                                                                                                                                                                                                |
| [actionsColumn](/api/rx-model-vue/functions/actionsColumn.md)                                           | 操作列：可选包含查看（view）和删除按钮                                                                                                                                                                                                                            |
| [applyClipboard](/api/rx-model-vue/functions/applyClipboard.md)                                         | 从内部剪贴板收集待写入操作（按列位置匹配，类 Excel 行为）。 cellType 必须一致；行/列数不足时循环复用。 跳过只读行、新增行与不可写列（列级只读、系统 / 选择 / 操作列）； 若目标列定义了 menuList，则跳过不在枚举范围内的值。                                       |
| [applyListViewColumns](/api/rx-model-vue/functions/applyListViewColumns.md)                             | 应用字段顺序与显隐，固定选择列和操作列的位置。                                                                                                                                                                                                                    |
| [applyPopoverPosition](/api/rx-model-vue/functions/applyPopoverPosition.md)                             | 将 calcPopoverPosition 的结果直接应用到弹出层 DOM 元素。                                                                                                                                                                                                          |
| [applySystemText](/api/rx-model-vue/functions/applySystemText.md)                                       | 从系统剪贴板文本（TSV）收集待写入操作。 布尔列自动将文本转为布尔值（true/1/yes/是 → true，false/0/no/否/空 → false）， 无法识别的值跳过；枚举列跳过不在 menuList 中的值；行/列数不足时循环复用。 跳过只读行、新增行与不可写列（列级只读、系统 / 选择 / 操作列）。 |
| [buildDetailTabs](/api/rx-model-vue/functions/buildDetailTabs.md)                                       | 根据实体元数据构建详情页标签列表                                                                                                                                                                                                                                  |
| [buildEditableColumns](/api/rx-model-vue/functions/buildEditableColumns.md)                             | 根据 EntityMetadata 构建可编辑的 VTable 列定义                                                                                                                                                                                                                    |
| [buildFieldTree](/api/rx-model-vue/functions/buildFieldTree.md)                                         | 将扁平字段列表转换为树结构                                                                                                                                                                                                                                        |
| [buildFieldTreeView](/api/rx-model-vue/functions/buildFieldTreeView.md)                                 | 为字段选择器裁剪树；命中子项时保留并展开祖先路径。                                                                                                                                                                                                                |
| [buildFormFields](/api/rx-model-vue/functions/buildFormFields.md)                                       | 根据实体元数据和表单模式构建表单字段列表                                                                                                                                                                                                                          |
| [buildListViewOrderBy](/api/rx-model-vue/functions/buildListViewOrderBy.md)                             | 构造数据库游标排序，分组字段优先，唯一键负责稳定分页。                                                                                                                                                                                                            |
| [buildListViewRecords](/api/rx-model-vue/functions/buildListViewRecords.md)                             | 将未填写的分组字段规范为 null，避免 VTable 丢弃 undefined 分组记录。                                                                                                                                                                                              |
| [buildListViewTableOptions](/api/rx-model-vue/functions/buildListViewTableOptions.md)                   | 构造可折叠分组及已加载记录计数，不将当前页计数冒充全量统计。                                                                                                                                                                                                      |
| [buildPropertyColumn](/api/rx-model-vue/functions/buildPropertyColumn.md)                               | 根据属性类型配置构建 VTable ColumnDefine                                                                                                                                                                                                                          |
| [buildTableOptions](/api/rx-model-vue/functions/buildTableOptions.md)                                   | 构建 ListTable 初始化选项                                                                                                                                                                                                                                         |
| [calcPopoverPosition](/api/rx-model-vue/functions/calcPopoverPosition.md)                               | 计算弹出层相对于触发元素的位置，优先下方展示，空间不足时向上。                                                                                                                                                                                                    |
| [calculateDropMode](/api/rx-model-vue/functions/calculateDropMode.md)                                   | 按 clientY 在目标矩形中的位置计算放置模式（组模式含 into 区间）                                                                                                                                                                                                   |
| [calendarDateOf](/api/rx-model-vue/functions/calendarDateOf.md)                                         | 纯日期值的日历日：恰为 UTC 零点时按 UTC 取日，否则按本地取日。                                                                                                                                                                                                    |
| [canReorderEntityList](/api/rx-model-vue/functions/canReorderEntityList.md)                             | 实体列表当前是否允许拖拽排序                                                                                                                                                                                                                                      |
| [changeCellValue](/api/rx-model-vue/functions/changeCellValue.md)                                       | 回写单元格值（不触发编辑事件）                                                                                                                                                                                                                                    |
| [cloneStructured](/api/rx-model-vue/functions/cloneStructured.md)                                       | 深复制模型状态中的结构化值，保留日期、字节序列和循环引用。                                                                                                                                                                                                        |
| [cn](/api/rx-model-vue/functions/cn.md)                                                                 | 拼接 CSS 类名（clsx 的薄封装）。                                                                                                                                                                                                                                  |
| [collectDeleteWrites](/api/rx-model-vue/functions/collectDeleteWrites.md)                               | 从选区收集 Delete/Backspace 需要清空的单元格写入列表。 跳过只读行、新增行与不可写列（列级只读、系统 / 选择 / 操作列）；不可写的布尔列也不进 boolCells， 免得没有写入却把开关刷成关。                                                                              |
| [collectReorderedIds](/api/rx-model-vue/functions/collectReorderedIds.md)                               | 收集拖拽排序后的非只读行 ID 列表                                                                                                                                                                                                                                  |
| [commitRowMove](/api/rx-model-vue/functions/commitRowMove.md)                                           | 协调一次行拖放的落库                                                                                                                                                                                                                                              |
| [completeTableEdit](/api/rx-model-vue/functions/completeTableEdit.md)                                   | 完成当前单元格编辑                                                                                                                                                                                                                                                |
| [computeTooltipPosition](/api/rx-model-vue/functions/computeTooltipPosition.md)                         | 计算 tooltip 在页面上的绝对位置                                                                                                                                                                                                                                   |
| [createDefaultFormData](/api/rx-model-vue/functions/createDefaultFormData.md)                           | 根据字段配置创建默认表单数据                                                                                                                                                                                                                                      |
| [createEntityDetailController](/api/rx-model-vue/functions/createEntityDetailController.md)             | 创建共享表单草稿和详情生命周期控制器。                                                                                                                                                                                                                            |
| [createEntityDialogController](/api/rx-model-vue/functions/createEntityDialogController.md)             | 创建独立于具体弹窗实现的生命周期控制器。                                                                                                                                                                                                                          |
| [createEntityDirtyTracker](/api/rx-model-vue/functions/createEntityDirtyTracker.md)                     | 创建「有没有未保存输入」的汇总状态，见 [EntityDirtyTracker](/api/rx-model-vue/classes/EntityDirtyTracker.md)。                                                                                                                                                    |
| [createEntityFormController](/api/rx-model-vue/functions/createEntityFormController.md)                 | 创建表单状态机的工厂入口。                                                                                                                                                                                                                                        |
| [createEntityListController](/api/rx-model-vue/functions/createEntityListController.md)                 | 创建不依赖展示层的实体列表控制器。                                                                                                                                                                                                                                |
| [createEntityRowNavigator](/api/rx-model-vue/functions/createEntityRowNavigator.md)                     | 创建行级键盘入口。                                                                                                                                                                                                                                                |
| [createFieldNodeMap](/api/rx-model-vue/functions/createFieldNodeMap.md)                                 | 创建字段名到节点的映射                                                                                                                                                                                                                                            |
| [createListTable](/api/rx-model-vue/functions/createListTable.md)                                       | 创建 VTable ListTable 实例                                                                                                                                                                                                                                        |
| [createListViewState](/api/rx-model-vue/functions/createListViewState.md)                               | 创建独立的列表视图初始状态。                                                                                                                                                                                                                                      |
| [createOperatorRegistry](/api/rx-model-vue/functions/createOperatorRegistry.md)                         | 创建 OperatorRegistry 实例的工厂函数                                                                                                                                                                                                                              |
| [createQueryBuilderController](/api/rx-model-vue/functions/createQueryBuilderController.md)             | 创建复用现有查询服务的 headless 控制器。                                                                                                                                                                                                                          |
| [createQueryBuilderService](/api/rx-model-vue/functions/createQueryBuilderService.md)                   | 创建 QueryBuilderService 实例的工厂函数                                                                                                                                                                                                                           |
| [createQueryConverter](/api/rx-model-vue/functions/createQueryConverter.md)                             | 创建 QueryConverter 实例的工厂函数                                                                                                                                                                                                                                |
| [createQueryTableController](/api/rx-model-vue/functions/createQueryTableController.md)                 | 创建不装配 VTable 的查询表格控制器。                                                                                                                                                                                                                              |
| [createSchemaFromEntities](/api/rx-model-vue/functions/createSchemaFromEntities.md)                     | 从多个 EntityMetadata 批量创建字段元数据                                                                                                                                                                                                                          |
| [createSchemaFromEntity](/api/rx-model-vue/functions/createSchemaFromEntity.md)                         | 从 EntityMetadata 创建字段元数据                                                                                                                                                                                                                                  |
| [createSchemaParser](/api/rx-model-vue/functions/createSchemaParser.md)                                 | 创建 SchemaParser 实例的工厂函数                                                                                                                                                                                                                                  |
| [createTheme](/api/rx-model-vue/functions/createTheme.md)                                               | 基于 daisyUI CSS 变量构建 VTable 主题                                                                                                                                                                                                                             |
| [createValidationService](/api/rx-model-vue/functions/createValidationService.md)                       | 创建 ValidationService 实例的工厂函数                                                                                                                                                                                                                             |
| [dateFieldDisplay](/api/rx-model-vue/functions/dateFieldDisplay.md)                                     | 取日期字段的显示方式。                                                                                                                                                                                                                                            |
| [defaultListOrderBy](/api/rx-model-vue/functions/defaultListOrderBy.md)                                 | 列表未按列排序时的游标排序                                                                                                                                                                                                                                        |
| [describeEntityRow](/api/rx-model-vue/functions/describeEntityRow.md)                                   | 一行给读屏的可读名：位置（第几行、共几行）与前三个主要字段的值。                                                                                                                                                                                                  |
| [describeHistoryBarrier](/api/rx-model-vue/functions/describeHistoryBarrier.md)                         | 撤销 / 重做按钮停用时的说明。                                                                                                                                                                                                                                     |
| [ensureBaseEditorRegistered](/api/rx-model-vue/functions/ensureBaseEditorRegistered.md)                 | 注册 VTable 基础编辑器（全局单例，重复调用仅注册一次）                                                                                                                                                                                                            |
| [entityToFormData](/api/rx-model-vue/functions/entityToFormData.md)                                     | 将实体对象转换为表单数据                                                                                                                                                                                                                                          |
| [extractEntityFields](/api/rx-model-vue/functions/extractEntityFields.md)                               | 从实体元数据中提取全部业务字段配置                                                                                                                                                                                                                                |
| [extractFieldsFromMetadata](/api/rx-model-vue/functions/extractFieldsFromMetadata.md)                   | 从 EntityMetadata 提取字段（支持递归关系）                                                                                                                                                                                                                        |
| [extractKeyValueFields](/api/rx-model-vue/functions/extractKeyValueFields.md)                           | 从 keyValue 属性的 properties 提取子字段列表                                                                                                                                                                                                                      |
| [extractRelationTargetFields](/api/rx-model-vue/functions/extractRelationTargetFields.md)               | 提取关系目标实体的字段（用于 EXISTS 子查询）                                                                                                                                                                                                                      |
| [extractSystemFields](/api/rx-model-vue/functions/extractSystemFields.md)                               | 从实体元数据中提取系统字段配置                                                                                                                                                                                                                                    |
| [filterVisibleFields](/api/rx-model-vue/functions/filterVisibleFields.md)                               | 过滤掉标记为隐藏的字段                                                                                                                                                                                                                                            |
| [findNodeByValue](/api/rx-model-vue/functions/findNodeByValue.md)                                       | 在树中查找节点                                                                                                                                                                                                                                                    |
| [findOptionLabel](/api/rx-model-vue/functions/findOptionLabel.md)                                       | 在弹出层选项列表中查找匹配项的 label。                                                                                                                                                                                                                            |
| [flattenFieldTree](/api/rx-model-vue/functions/flattenFieldTree.md)                                     | 将字段树展平为选项列表                                                                                                                                                                                                                                            |
| [formatAsTsv](/api/rx-model-vue/functions/formatAsTsv.md)                                               | 将 ClipboardContent 序列化为 TSV 字符串                                                                                                                                                                                                                           |
| [formatDateToYmd](/api/rx-model-vue/functions/formatDateToYmd.md)                                       | 将日期格式化为 YYYY-MM-DD 字符串。                                                                                                                                                                                                                                |
| [formatDateValue](/api/rx-model-vue/functions/formatDateValue.md)                                       | 格式化日期值为本地字符串                                                                                                                                                                                                                                          |
| [formatEntityFieldValue](/api/rx-model-vue/functions/formatEntityFieldValue.md)                         | 将字段值格式化为展示用字符串                                                                                                                                                                                                                                      |
| [formatEntitySaveError](/api/rx-model-vue/functions/formatEntitySaveError.md)                           | 用表单显示名解释当前实体的唯一字段冲突与写入前置条件的拒绝，其余写入错误保留原文。                                                                                                                                                                                |
| [formDataToEntityChanges](/api/rx-model-vue/functions/formDataToEntityChanges.md)                       | 计算表单数据相对原实体对象的变更集                                                                                                                                                                                                                                |
| [generateId](/api/rx-model-vue/functions/generateId.md)                                                 | 生成唯一 ID 用于 QueryBuilder 规则和规则组的标识                                                                                                                                                                                                                  |
| [getCSSVariables](/api/rx-model-vue/functions/getCSSVariables.md)                                       | 从 CSS 自定义属性读取 daisyUI 主题色                                                                                                                                                                                                                              |
| [getCSSVariableValue](/api/rx-model-vue/functions/getCSSVariableValue.md)                               | 读取单个 CSS 变量值，为空时回退到默认值                                                                                                                                                                                                                           |
| [getDefaultColors](/api/rx-model-vue/functions/getDefaultColors.md)                                     | 返回默认颜色集合                                                                                                                                                                                                                                                  |
| [getDefaultOperatorRegistry](/api/rx-model-vue/functions/getDefaultOperatorRegistry.md)                 | 获取默认操作符注册表                                                                                                                                                                                                                                              |
| [getDefaultValueForType](/api/rx-model-vue/functions/getDefaultValueForType.md)                         | 返回指定输入控件类型的默认值。                                                                                                                                                                                                                                    |
| [getDisplayNamePath](/api/rx-model-vue/functions/getDisplayNamePath.md)                                 | 获取完整的 displayName 路径                                                                                                                                                                                                                                       |
| [getDocumentRootStyle](/api/rx-model-vue/functions/getDocumentRootStyle.md)                             | 获取文档根元素的计算样式                                                                                                                                                                                                                                          |
| [getInputType](/api/rx-model-vue/functions/getInputType.md)                                             | 根据字段类型和运算符确定查询条件值的输入控件类型。                                                                                                                                                                                                                |
| [getListViewFields](/api/rx-model-vue/functions/getListViewFields.md)                                   | 从表格列提取可配置字段，排除操作与选择列。                                                                                                                                                                                                                        |
| [getOperatorsForType](/api/rx-model-vue/functions/getOperatorsForType.md)                               | 根据字段类型获取适用的操作符                                                                                                                                                                                                                                      |
| [getOptionGroupChildren](/api/rx-model-vue/functions/getOptionGroupChildren.md)                         | 获取 CascadeSelect 的 optionGroupChildren 配置                                                                                                                                                                                                                    |
| [getRelationIgnoreKeys](/api/rx-model-vue/functions/getRelationIgnoreKeys.md)                           | 获取关系需要忽略的键（避免循环引用）                                                                                                                                                                                                                              |
| [getRowActions](/api/rx-model-vue/functions/getRowActions.md)                                           | 某一行可用的行内操作：与操作列给这一行画出的图标同一判定。                                                                                                                                                                                                        |
| [getTableContainer](/api/rx-model-vue/functions/getTableContainer.md)                                   | 获取表格 DOM 容器元素                                                                                                                                                                                                                                             |
| [handleTableKeydown](/api/rx-model-vue/functions/handleTableKeydown.md)                                 | 表格容器 keydown 事件处理 — 剪贴板快捷键 + 布尔切换 + 删除。 编辑状态下不拦截剪贴板快捷键与删除键。                                                                                                                                                               |
| [isDocumentDarkMode](/api/rx-model-vue/functions/isDocumentDarkMode.md)                                 | 判断当前文档是否处于暗色模式                                                                                                                                                                                                                                      |
| [isNumberStepSnap](/api/rx-model-vue/functions/isNumberStepSnap.md)                                     | 判断一次数字提交是否只是把输入值吸附到步长格上。                                                                                                                                                                                                                  |
| [isRowDragEnabled](/api/rx-model-vue/functions/isRowDragEnabled.md)                                     | 表格当前是否允许行拖动                                                                                                                                                                                                                                            |
| [isRule](/api/rx-model-vue/functions/isRule.md)                                                         | 类型守卫：判断是否为规则                                                                                                                                                                                                                                          |
| [isRuleGroup](/api/rx-model-vue/functions/isRuleGroup.md)                                               | 类型守卫：判断是否为规则组                                                                                                                                                                                                                                        |
| [isTableEditing](/api/rx-model-vue/functions/isTableEditing.md)                                         | 检查表格是否正在编辑中                                                                                                                                                                                                                                            |
| [localizeEntityFormFields](/api/rx-model-vue/functions/localizeEntityFormFields.md)                     | 更新已打开表单中的显示标签，保留字段配置与调用方的数据状态。                                                                                                                                                                                                      |
| [localizeEntityMetadata](/api/rx-model-vue/functions/localizeEntityMetadata.md)                         | 克隆显示元数据并解析实体、属性与关系文案，原实体声明及存储合同保持不变。                                                                                                                                                                                          |
| [lucideToSvgElement](/api/rx-model-vue/functions/lucideToSvgElement.md)                                 | 将 `LucideIconData` 转为内联 SVG 元素（DOM API 构造，免疫标记注入）                                                                                                                                                                                               |
| [makeDeleteIcons](/api/rx-model-vue/functions/makeDeleteIcons.md)                                       | 生成删除按钮的图标选项（SVG 图标 + 文字标签）                                                                                                                                                                                                                     |
| [makeEditorForReadonly](/api/rx-model-vue/functions/makeEditorForReadonly.md)                           | 构建编辑器函数：非只读行使用指定编辑器名称，只读行返回 undefined                                                                                                                                                                                                  |
| [makeViewIcons](/api/rx-model-vue/functions/makeViewIcons.md)                                           | 生成查看按钮的图标选项（仅 SVG，避免 text 撑满剩余宽度）                                                                                                                                                                                                          |
| [mapPropertyType](/api/rx-model-vue/functions/mapPropertyType.md)                                       | 将 PropertyType 映射到 FieldMetadata 的 type                                                                                                                                                                                                                      |
| [modelText](/api/rx-model-vue/functions/modelText.md)                                                   | 读取组件目录，应用配置的目录优先。                                                                                                                                                                                                                                |
| [moveListViewItem](/api/rx-model-vue/functions/moveListViewItem.md)                                     | 移动字段或排序规则，越过边界时保留原顺序。                                                                                                                                                                                                                        |
| [normalizeKVSchemaEntryType](/api/rx-model-vue/functions/normalizeKVSchemaEntryType.md)                 | 将实体属性类型归一化为 keyValue Schema 值类型                                                                                                                                                                                                                     |
| [observeDocumentTheme](/api/rx-model-vue/functions/observeDocumentTheme.md)                             | 观察文档主题变化：根节点的 `data-theme`、内联 `style`（运行时覆盖的主色 / 圆角写在这里）， 以及在没有显式 `data-theme` 时系统明暗的变化。                                                                                                                         |
| [organizeFields](/api/rx-model-vue/functions/organizeFields.md)                                         | 对字段进行分组和排序                                                                                                                                                                                                                                              |
| [parseCommaSeparatedInput](/api/rx-model-vue/functions/parseCommaSeparatedInput.md)                     | 将逗号分隔的字符串解析为数组。 当 fieldType 为 'number' 时返回数字数组，否则返回字符串数组。                                                                                                                                                                      |
| [parseEntityFieldValue](/api/rx-model-vue/functions/parseEntityFieldValue.md)                           | 将原始值解析为指定字段类型的目标值                                                                                                                                                                                                                                |
| [parseEntityFieldValueStrict](/api/rx-model-vue/functions/parseEntityFieldValueStrict.md)               | 严格解析表单输入；失败时返回结构化原因，调用方不得覆盖原始输入。                                                                                                                                                                                                  |
| [parsePropertyColumnValue](/api/rx-model-vue/functions/parsePropertyColumnValue.md)                     | 将 input-editor 输入的字符串值解析回属性原始类型                                                                                                                                                                                                                  |
| [parseYmdToLocalDate](/api/rx-model-vue/functions/parseYmdToLocalDate.md)                               | 将 YYYY-MM-DD 字符串解析为本地时区的 Date。                                                                                                                                                                                                                       |
| [patchDragIconForReadonlyRows](/api/rx-model-vue/functions/patchDragIconForReadonlyRows.md)             | HACK: VTable 不提供禁用特定行拖拽的 API，通过 monkey-patch 内部属性实现                                                                                                                                                                                           |
| [pinsSingleOrderDomain](/api/rx-model-vue/functions/pinsSingleOrderDomain.md)                           | 固定查询是否恰好钉住一条完整的排序域                                                                                                                                                                                                                              |
| [positionOverlayPanel](/api/rx-model-vue/functions/positionOverlayPanel.md)                             | 将浮层面板定位到单元格下方（空间不足时翻转到上方）                                                                                                                                                                                                                |
| [preserveActionsColumnWidthOnResize](/api/rx-model-vue/functions/preserveActionsColumnWidthOnResize.md) | 手动调整数据列时保持操作列的当前内容宽度，避免 autoFillWidth 重新分配冻结列。                                                                                                                                                                                     |
| [provideQueryBuilderTheme](/api/rx-model-vue/functions/provideQueryBuilderTheme.md)                     | 提供自定义查询构建器主题（须在组件的 `setup` 阶段调用）。                                                                                                                                                                                                         |
| [readDateFieldParts](/api/rx-model-vue/functions/readDateFieldParts.md)                                 | 把存储的日期值拆成日期控件的两段值。                                                                                                                                                                                                                              |
| [readRowMove](/api/rx-model-vue/functions/readRowMove.md)                                               | 从一次行拖放读出被拖行与落点邻居                                                                                                                                                                                                                                  |
| [refocusTable](/api/rx-model-vue/functions/refocusTable.md)                                             | 编辑结束后将焦点还给 VTable root element（tabindex=0 的 .vtable div = ctx.container = table.getElement()），使方向键导航继续工作                                                                                                                                  |
| [refreshFormValidationResult](/api/rx-model-vue/functions/refreshFormValidationResult.md)               | 按当前字段标签和语言重放已显示的校验错误，保留解析失败时的原输入。                                                                                                                                                                                                |
| [registerEditor](/api/rx-model-vue/functions/registerEditor.md)                                         | 注册自定义编辑器                                                                                                                                                                                                                                                  |
| [renewEntityWriteExpectations](/api/rx-model-vue/functions/renewEntityWriteExpectations.md)             | 用户明确切回表单打开时的那条分支之后，重新记下打开着的表单的预期分支                                                                                                                                                                                              |
| [restoreTableRecords](/api/rx-model-vue/functions/restoreTableRecords.md)                               | 把表格行恢复成最近一次提交的顺序                                                                                                                                                                                                                                  |
| [revalidateFormField](/api/rx-model-vue/functions/revalidateFormField.md)                               | 重新校验已有错误的变更字段，保留其他字段的反馈。                                                                                                                                                                                                                  |
| [scheduleEditorSetup](/api/rx-model-vue/functions/scheduleEditorSetup.md)                               | 延迟执行编辑器初始化（注册外部点击监听 + 聚焦），避免 VTable 事件干扰                                                                                                                                                                                             |
| [setCellSwitchState](/api/rx-model-vue/functions/setCellSwitchState.md)                                 | 设置 switch/checkbox/radio 单元格视觉状态                                                                                                                                                                                                                         |
| [setRowDragEnabled](/api/rx-model-vue/functions/setRowDragEnabled.md)                                   | 运行时开关表格的行拖动手柄                                                                                                                                                                                                                                        |
| [setTableI18n](/api/rx-model-vue/functions/setTableI18n.md)                                             | 将组件运行时绑定到表格实例，编辑器按所属表格读取。                                                                                                                                                                                                                |
| [snapshotSelection](/api/rx-model-vue/functions/snapshotSelection.md)                                   | 将当前 VTable 选区快照为剪贴板内容。                                                                                                                                                                                                                              |
| [sortFormFields](/api/rx-model-vue/functions/sortFormFields.md)                                         | 按字段的 order 升序排序                                                                                                                                                                                                                                           |
| [structuralEqual](/api/rx-model-vue/functions/structuralEqual.md)                                       | 结构化深比较，替代 JSON.stringify 比较。 递归比较对象和数组，不依赖 key 序列化顺序。 支持循环引用检测，避免无限递归。                                                                                                                                             |
| [syncHeaderSortIcon](/api/rx-model-vue/functions/syncHeaderSortIcon.md)                                 | 同步列头排序图标，不执行客户端排序                                                                                                                                                                                                                                |
| [updateTableRecords](/api/rx-model-vue/functions/updateTableRecords.md)                                 | 更新表格数据并恢复数据列宽；操作列按内容重新计算宽度。                                                                                                                                                                                                            |
| [useEntityDetail](/api/rx-model-vue/functions/useEntityDetail.md)                                       | Vue 实体详情绑定；配置变更不会丢弃草稿。                                                                                                                                                                                                                          |
| [useEntityDialog](/api/rx-model-vue/functions/useEntityDialog.md)                                       | Vue 对话框生命周期绑定。                                                                                                                                                                                                                                          |
| [useEntityForm](/api/rx-model-vue/functions/useEntityForm.md)                                           | Vue 表单绑定；深度同步宿主数据并在卸载时释放控制器。                                                                                                                                                                                                              |
| [useEntityList](/api/rx-model-vue/functions/useEntityList.md)                                           | Vue 实体列表绑定；查询、排序、分页、记录与能力输入只同步真正变化的项。                                                                                                                                                                                            |
| [useQueryBuilder](/api/rx-model-vue/functions/useQueryBuilder.md)                                       | Vue 查询构建器绑定，深度同步字段元数据。                                                                                                                                                                                                                          |
| [useQueryTable](/api/rx-model-vue/functions/useQueryTable.md)                                           | Vue 查询表格状态绑定；输入同步规则与 `useEntityList` 相同。                                                                                                                                                                                                       |
| [validateEntityFieldValue](/api/rx-model-vue/functions/validateEntityFieldValue.md)                     | 校验单个字段值是否满足字段配置约束                                                                                                                                                                                                                                |
| [validateField](/api/rx-model-vue/functions/validateField.md)                                           | 校验单个表单字段值                                                                                                                                                                                                                                                |
| [validateForm](/api/rx-model-vue/functions/validateForm.md)                                             | 校验整份表单数据                                                                                                                                                                                                                                                  |
| [writeDateFieldParts](/api/rx-model-vue/functions/writeDateFieldParts.md)                               | 把日期控件的两段值合成要存储的 ISO 时刻。                                                                                                                                                                                                                         |

## References

### EntityCreateDialog \{#entitycreatedialog\}

Renames and re-exports [EntityList](/api/rx-model-vue/variables/EntityList.md)

---

### EntityDetail \{#entitydetail\}

Renames and re-exports [EntityList](/api/rx-model-vue/variables/EntityList.md)

---

### EntityDialog \{#entitydialog\}

Renames and re-exports [EntityList](/api/rx-model-vue/variables/EntityList.md)

---

### EntityForm \{#entityform\}

Renames and re-exports [EntityList](/api/rx-model-vue/variables/EntityList.md)

---

### EntityTable \{#entitytable\}

Renames and re-exports [EntityList](/api/rx-model-vue/variables/EntityList.md)

---

### FieldSelector \{#fieldselector\}

Renames and re-exports [EntityList](/api/rx-model-vue/variables/EntityList.md)

---

### OperatorSelector \{#operatorselector\}

Renames and re-exports [EntityList](/api/rx-model-vue/variables/EntityList.md)

---

### PopoverSelect \{#popoverselect\}

Renames and re-exports [EntityList](/api/rx-model-vue/variables/EntityList.md)

---

### QueryBuilder \{#querybuilder\}

Renames and re-exports [EntityList](/api/rx-model-vue/variables/EntityList.md)

---

### QueryGroup \{#querygroup\}

Renames and re-exports [EntityList](/api/rx-model-vue/variables/EntityList.md)

---

### QueryRule \{#queryrule\}

Renames and re-exports [EntityList](/api/rx-model-vue/variables/EntityList.md)

---

### QueryTable \{#querytable\}

Renames and re-exports [EntityList](/api/rx-model-vue/variables/EntityList.md)

---

### SubqueryBuilder \{#subquerybuilder\}

Renames and re-exports [EntityList](/api/rx-model-vue/variables/EntityList.md)

---

### TreeSelect \{#treeselect\}

Renames and re-exports [EntityList](/api/rx-model-vue/variables/EntityList.md)

---

### ValueInput \{#valueinput\}

Renames and re-exports [EntityList](/api/rx-model-vue/variables/EntityList.md)
