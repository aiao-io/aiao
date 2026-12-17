# @aiao/rx-model-angular

## Headless 绑定

没有默认展示层时，从 `@aiao/rx-model-angular/headless` 注入共享控制器：

```ts
import { injectEntityForm } from '@aiao/rx-model-angular/headless';

const { controller, snapshot } = injectEntityForm(() => ({ fields: fields(), data: data(), mode: 'edit' }));
controller.setField('title', value);
```

`snapshot()` 是只读 Angular signal；选项可传普通对象、signal 或 getter。需要跟随宿主 signal 更新时传 signal/getter，内容相同的输入和字段/模式更新不会覆盖未提交草稿；`DestroyRef` 销毁时自动清理订阅。只使用 headless 入口不需要 VTable 或 Tailwind。

AiaoRX Model 的 Angular 组件集：以实体元数据驱动的列表、详情、表单、对话框、可编辑表格与可视化查询构建器。所有领域逻辑来自框架无关核心包 [`@aiao/rx-model`](https://github.com/aiao-io/aiao/tree/main/packages/rx-model)，本包只承载 Angular 组件壳与 CDK/浏览器集成。

## 组件一览

| 组件                    | selector           | 职责                                                                                                                                                |
| ----------------------- | ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `EntityListComponent`   | `rx-entity-list`   | 无限滚动实体列表：行内编辑（微任务批量合并写入）、撤销/重做（依赖 `@aiao/rx-plugin-history`）、筛选弹层（内嵌查询构建器）、级联新增、多对多选择模式 |
| `EntityDetailComponent` | `rx-entity-detail` | Tab 式实体详情：基础表单 + 关系表格；create 模式先建内存草稿实体，保存才落库；可选 CDK Dialog 语境                                                  |
| `EntityFormComponent`   | `rx-entity-form`   | 元数据驱动表单：按字段类型渲染 12 类输入控件，create/edit/view 三模式                                                                               |
| `EntityDialogComponent` | `rx-entity-dialog` | CDK Dialog 外壳：拖拽、8 向缩放、全屏切换                                                                                                           |
| `EntityTableComponent`  | `rx-entity-table`  | VTable 宿主：事件绑定、暗色主题、剪贴板/键盘/tooltip 桥接                                                                                           |
| `QueryTableComponent`   | `rx-query-table`   | 带筛选状态栏与 `filterBar`/`emptyState` 插槽的查询表格                                                                                              |
| `QueryBuilderComponent` | `rx-query-builder` | 可视化查询构建器根组件（AND/OR 分组、拖拽重排、子查询、主题注入）                                                                                   |

另有 `ENTITY_TABLE_CONFIG`、`QUERY_BUILDER_THEME` 注入 token 与 `provideQueryBuilderTheme()`。

## Headless 状态与异步动作

`injectEntityForm`、`injectQueryBuilder`、`injectEntityList`、`injectEntityDetail`、`injectEntityDialog` 和 `injectQueryTable` 返回 `{ controller, snapshot }`。列表切换查询、排序或页码会清除旧页，再由 `refresh()` 调用数据源；过期请求不会回写。批量删除可能部分成功，成功项先收敛，失败原因以 `AggregateError.errors` 返回。详情保存会拒绝重复调用，输入切换、取消或关闭后的迟到结果不会覆盖新会话。

默认 QueryBuilder、列表和详情尚未全部复用新控制器；headless 的历史/手动排序与三框架完整独立 UI 示例仍待完成。完整状态契约、交互责任与渐进迁移见[Headless 实体能力](../../website/docs/entity-model/headless.md)。

### `EntityDetailComponent` 的编辑行为

- edit 模式按 `entityId` 从 Repository 加载实例。编辑目标未就绪（加载中或加载失败）时表单内部动作隐藏、tabs 下方只留「取消」，提交被拦截；就绪后表单按加载到的实例重置，未就绪期间的输入不保留。
- `fixedFormData` 的取值只合入 create 草稿与无实例的透传表单；已加载实例的 edit 模式下只把对应字段设为只读，显示实例自身的值。

以上与 React 端一致。Vue 端在这两点上是框架差异：编辑目标加载期间允许输入，就绪后合入表单、随下次提交落库；edit 模式把 `fixedFormData` 叠加在实例数据上显示（对应字段同样只读，保存不改写实例上的原值）。

## 样式约定（重要）

组件模板使用 **Tailwind CSS v4 + daisyUI v5** 类名；本包**不发布编译 CSS**（无 reset、无主题、无 daisyUI 打包），只注册自身模板为 Tailwind 扫描源，由消费方应用的样式管线生成工具类，app 主题保持权威。

消费方接入（需自备 Tailwind 管线）：

```css
@import 'tailwindcss';
@plugin 'daisyui';
@import '@aiao/rx-model-angular/tailwind.css';
```

没有 Tailwind 管线的工程渲染出的组件无样式——这是文档化行为。

## 使用

```ts
import { EntityListComponent } from '@aiao/rx-model-angular';

@Component({
  imports: [EntityListComponent],
  template: `<rx-entity-list name="Todo" namespace="public" />`
})
export class TodoPage {}
```

撤销/重做依赖 `@aiao/rx-plugin-history`：宿主装配该插件后 `EntityListComponent` 自动获得 undo/redo 能力（未装插件时按钮保持禁用，不报错）。

## 开发

```bash
pnpm nx test rx-model-angular        # Vitest + @analogjs（真实组件渲染）
pnpm nx build rx-model-angular       # ng-packagr partial 编译
```
