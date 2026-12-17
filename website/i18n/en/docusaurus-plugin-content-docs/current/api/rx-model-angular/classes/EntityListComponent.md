# EntityListComponent

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:207](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L207)

实体列表组件

封装了实体列表的完整 UI：工具栏（显示名称、筛选、撤销/重做、新增）+ 数据表格。
通过 `namespace` 和 `name` 输入定位 AiaoRx 实体，实现懒加载分页和 CRUD 操作。

## Example

```html
<rx-entity-list [name]="name()" [namespace]="namespace()" />
```

## Implements

- `OnDestroy`

## Constructors

### Constructor

```ts
new EntityListComponent(): EntityListComponent;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:632](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L632)

#### Returns

`EntityListComponent`

## Properties

### $isFilterQuery \{#isfilterquery\}

```ts
readonly $isFilterQuery: Signal<boolean>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:491](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L491)

---

### actionsMaxWidth \{#actionsmaxwidth\}

```ts
readonly actionsMaxWidth: InputSignal<string | number | undefined>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:424](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L424)

操作列最大宽度；初始宽度随按钮内容自动计算。

---

### alreadyLinkedIds \{#alreadylinkedids\}

```ts
readonly alreadyLinkedIds: InputSignal<Set<string>>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:457](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L457)

已关联的实体 ID 集合（选择模式下过滤掉，不再展示）

---

### baseTableColumns \{#basetablecolumns\}

```ts
protected readonly baseTableColumns: Signal<ColumnsDefine>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:393](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L393)

---

### canRedo \{#canredo\}

```ts
readonly canRedo: Signal<boolean>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:546](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L546)

---

### canUndo \{#canundo\}

```ts
readonly canUndo: Signal<boolean>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:545](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L545)

---

### createFormFieldConfigs \{#createformfieldconfigs\}

```ts
readonly createFormFieldConfigs: Signal<FormFieldConfig[]>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:564](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L564)

---

### creationChain \{#creationchain\}

```ts
readonly creationChain: InputSignal<string[]>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:442](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L442)

创建链路中的实体类型（namespace:name），用于阻断循环创建

---

### deleteError \{#deleteerror\}

```ts
readonly deleteError: WritableSignal<string | null>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:583](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L583)

最近一次删除被存储层拒绝的原因（如仍被其他记录引用）；重新删除或切换实体时清除，`null` 为无错误

---

### deleting \{#deleting\}

```ts
protected readonly deleting: Signal<boolean>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:419](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L419)

---

### dirtyChange \{#dirtychange\}

```ts
readonly dirtyChange: OutputEmitterRef<boolean>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:479](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L479)

列表打开的新增 / 编辑表单是否有未保存输入，状态变化时输出。

#### Remarks

未保存输入指对话框里还没点保存的表单取值（改回原值就不算），以及关系页签里嵌套列表的同类输入、
随父实体一起保存的本地草稿；判定在 `@aiao/rx-model` 的 `EntityDirtyTracker`，三端同一套规则。
表单在 `change`（失焦或回车）时才提交取值，失焦之前的按键还不算输入。
只在状态真正变化时输出：保存成功、取消与关闭对话框都回到 `false`；组件销毁时仍是 `true` 就补发一次 `false`
（在 `ngOnDestroy` 里发出，模板上的监听那时还在），宿主不会停在 `true`。
宿主据此在离开页面前提示、在同步或切换前拦下，React / Vue 端对应 `onDirtyChange` 属性与 `dirty-change` 事件。

---

### displayName \{#displayname\}

```ts
readonly displayName: Signal<string>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:507](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L507)

---

### draftParentEntity \{#draftparententity\}

```ts
readonly draftParentEntity: InputSignal<EntityInstance | null>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:436](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L436)

草稿父实体（用于级联新增场景，子实体通过关系API注册到父实体）

---

### editChain \{#editchain\}

```ts
readonly editChain: InputSignal<string[]>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:445](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L445)

已打开详情对话框的记录 id 栈（含祖先记录），「查看」前检查以防无限套娃

---

### filteredCount \{#filteredcount\}

```ts
readonly filteredCount: Signal<number>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:531](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L531)

---

### filterQuery \{#filterquery\}

```ts
readonly filterQuery: WritableSignal<FilterQuery>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:485](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L485)

---

### fixedFormData \{#fixedformdata\}

```ts
readonly fixedFormData: InputSignal<EntityFormData | undefined>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:433](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L433)

预填充的外键数据（级联新增时传递给子实体对话框）

---

### fixedQuery \{#fixedquery\}

```ts
readonly fixedQuery: InputSignal<FilterQuery | undefined>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:427](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L427)

固定查询条件，与用户筛选条件做 AND 合并（用于关系属性过滤，如 ownerId = currentId）

---

### Funnel \{#funnel\}

```ts
protected readonly Funnel: typeof LucideFunnel;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:368](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L368)

---

### initialFilter \{#initialfilter\}

```ts
readonly initialFilter: InputSignal<string | undefined>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:430](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L430)

外部导航传入的初始筛选条件（JSON 字符串），如 Query Builder「应用到实体浏览」

---

### isBrowser \{#isbrowser\}

```ts
readonly isBrowser: boolean;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:505](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L505)

---

### isCreateBlocked \{#iscreateblocked\}

```ts
readonly isCreateBlocked: Signal<boolean>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:526](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L526)

当前实体不接受从列表新增：`create` 只许系统写，或已在祖先创建链路中（循环创建检测）

---

### isInitialLoading \{#isinitialloading\}

```ts
readonly isInitialLoading: Signal<boolean>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:533](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L533)

---

### isLoadingMore \{#isloadingmore\}

```ts
readonly isLoadingMore: Signal<boolean>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:538](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L538)

---

### isM2m \{#ism2m\}

```ts
readonly isM2m: Signal<boolean>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:579](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L579)

---

### isQueryActive \{#isqueryactive\}

```ts
readonly isQueryActive: Signal<boolean>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:530](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L530)

---

### isSelectMode \{#isselectmode\}

```ts
readonly isSelectMode: Signal<boolean>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:578](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L578)

---

### listTableOptions \{#listtableoptions\}

```ts
protected readonly listTableOptions: Signal<Partial<ListTableConstructorOptions>>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:404](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L404)

---

### loadMore \{#loadmore\}

```ts
protected readonly loadMore: Signal<(() => void) | undefined>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:413](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L413)

---

### m2mAlreadyLinkedIds \{#m2malreadylinkedids\}

```ts
readonly m2mAlreadyLinkedIds: Signal<Set<string>>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:617](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L617)

---

### m2mSelectTpl \{#m2mselecttpl\}

```ts
readonly m2mSelectTpl: Signal<TemplateRef<void> | undefined>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:581](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L581)

---

### mode \{#mode\}

```ts
readonly mode: InputSignal<"select" | "default">;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:454](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L454)

列表模式：default=普通列表, select=选择模式（带 checkbox 列）

---

### name \{#name\}

```ts
readonly name: InputSignal<string>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:422](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L422)

---

### namespace \{#namespace\}

```ts
readonly namespace: InputSignal<string>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:421](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L421)

---

### parentEntity \{#parententity\}

```ts
readonly parentEntity: InputSignal<EntityInstance | null>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:451](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L451)

父实体实例（用于 M2M 关系操作，包含 draft 和已保存实体）

---

### parentRelationName \{#parentrelationname\}

```ts
readonly parentRelationName: InputSignal<string | undefined>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:439](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L439)

父实体上关系属性名（如 'children'），用于调用 parent.children$.add(child)

---

### pendingErrorCount \{#pendingerrorcount\}

```ts
readonly pendingErrorCount: WritableSignal<number>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:503](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L503)

未填完整的条件处数（「确定」不可用时在按钮栏说明原因）。

---

### pendingQuery \{#pendingquery\}

```ts
readonly pendingQuery: WritableSignal<FilterQuery>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:495](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L495)

---

### pendingQueryValid \{#pendingqueryvalid\}

```ts
readonly pendingQueryValid: WritableSignal<boolean>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:501](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L501)

---

### queryBuilderFields \{#querybuilderfields\}

```ts
readonly queryBuilderFields: Signal<FieldMetadata[]>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:556](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L556)

---

### queryBuilderInitialQuery \{#querybuilderinitialquery\}

```ts
protected readonly queryBuilderInitialQuery: Signal<AiaoRxQueryOutput<Record<string, unknown>>>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:409](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L409)

---

### Redo2 \{#redo2\}

```ts
protected readonly Redo2: typeof LucideRedo2;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:367](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L367)

---

### redoCount \{#redocount\}

```ts
readonly redoCount: Signal<number>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:544](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L544)

---

### redoHint \{#redohint\}

```ts
readonly redoHint: Signal<string | null>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:552](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L552)

重做按钮停用时的说明，同 [undoHint](#undohint)

---

### relationFieldAction \{#relationfieldaction\}

```ts
readonly relationFieldAction: InputSignal<
  | TemplateRef<RelationFieldActionContext>
  | undefined>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:482](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L482)

渲染新建表单中可编辑关联字段的扩展操作。

---

### relationKind \{#relationkind\}

```ts
readonly relationKind: InputSignal<RelationKind | undefined>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:448](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L448)

关系类型（MANY_TO_MANY 时启用选择模式）

---

### reorderError \{#reordererror\}

```ts
readonly reorderError: WritableSignal<string | null>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:591](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L591)

最近一次拖放排序落库失败的提示；`null` 为无错误

---

### rowAnnouncement \{#rowannouncement\}

```ts
readonly rowAnnouncement: WritableSignal<string>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:585](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L585)

给读屏的行级播报（删除成功，US-546）。

---

### rowDragEnabled \{#rowdragenabled\}

```ts
readonly rowDragEnabled: Signal<boolean>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:594](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L594)

当前列表是否允许拖放排序（行拖动手柄是否显示）

---

### saveToast \{#savetoast\}

```ts
readonly saveToast: WritableSignal<boolean>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:587](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L587)

保存成功 toast（2 秒自动消失）。

---

### selectedCount \{#selectedcount\}

```ts
readonly selectedCount: Signal<number>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:615](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L615)

---

### selectedIds \{#selectedids\}

```ts
readonly selectedIds: WritableSignal<Set<string>>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:614](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L614)

---

### selectionCancelled \{#selectioncancelled\}

```ts
readonly selectionCancelled: OutputEmitterRef<void>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:466](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L466)

选择模式：取消选择时触发

---

### selectionConfirmed \{#selectionconfirmed\}

```ts
readonly selectionConfirmed: OutputEmitterRef<EntityInstance[]>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:463](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L463)

选择模式：确认选择时触发，携带选中的实体实例

---

### showFilterPopover \{#showfilterpopover\}

```ts
readonly showFilterPopover: WritableSignal<boolean>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:493](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L493)

---

### sourceTableRecords \{#sourcetablerecords\}

```ts
protected readonly sourceTableRecords: Signal<EntityTableRecord[]>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:374](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L374)

---

### tableColumns \{#tablecolumns\}

```ts
readonly tableColumns: Signal<ColumnDefine[]>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:571](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L571)

---

### tableRecords \{#tablerecords\}

```ts
readonly tableRecords: Signal<EntityTableRecord[]>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:575](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L575)

---

### Undo2 \{#undo2\}

```ts
protected readonly Undo2: typeof LucideUndo2;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:366](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L366)

---

### undoCount \{#undocount\}

```ts
readonly undoCount: Signal<number>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:543](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L543)

---

### undoHint \{#undohint\}

```ts
readonly undoHint: Signal<string | null>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:548](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L548)

撤销按钮停用时的说明：栈停在子分支分叉点（US-315）；能撤销或不是这个原因时为 `null`

---

### viewEntity \{#viewentity\}

```ts
readonly viewEntity: OutputEmitterRef<EntityTableRecord>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:460](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L460)

点击「查看」按钮时触发，携带对应行记录；组件同时打开内置编辑对话框（记录已在 editChain 中或为未保存草稿时仅 emit）

---

### viewFields \{#viewfields\}

```ts
readonly viewFields: Signal<ListViewField[]>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:572](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L572)

---

### viewState \{#viewstate\}

```ts
protected readonly viewState: WritableSignal<ListViewState>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:370](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L370)

---

### writeBlockedMessage \{#writeblockedmessage\}

```ts
readonly writeBlockedMessage: Signal<string | undefined>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:518](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L518)

整个实体的写入口为什么都关着（US-029 AC#20）：只读实例，或有规则形式的操作而授权快照还没取到；
列表顶部据此给出可读的原因，`undefined` 时不出提示

---

### X \{#x\}

```ts
protected readonly X: typeof LucideX;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:369](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L369)

## Accessors

### modelI18n \{#modeli18n\}

#### Get Signature

```ts
get modelI18n(): ModelI18n;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:628](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L628)

##### Returns

[`ModelI18n`](/api/rx-model-angular/interfaces/ModelI18n.md)

---

### t \{#t\}

#### Get Signature

```ts
get t(): (key, params?) => string;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:625](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L625)

##### Returns

(`key`, `params?`) => `string`

## Methods

### applyFilter() \{#applyfilter\}

```ts
applyFilter(): void;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:691](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L691)

#### Returns

`void`

---

### cancelDelete() \{#canceldelete\}

```ts
cancelDelete(): void;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:807](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L807)

取消删除确认：键盘触发时焦点回到原行（确认后弹层关闭不再走这里）。

#### Returns

`void`

---

### cancelSelection() \{#cancelselection\}

```ts
cancelSelection(): void;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:925](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L925)

#### Returns

`void`

---

### confirmDelete() \{#confirmdelete\}

```ts
confirmDelete(): Promise<void>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:778](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L778)

确认弹层里的删除执行（与删除图标同一条路径）。

#### Returns

`Promise`&lt;`void`&gt;

---

### confirmSelection() \{#confirmselection\}

```ts
confirmSelection(): void;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:915](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L915)

#### Returns

`void`

---

### m2mCancelSelection() \{#m2mcancelselection\}

```ts
m2mCancelSelection(): void;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:911](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L911)

#### Returns

`void`

---

### ngOnDestroy() \{#ngondestroy\}

```ts
ngOnDestroy(): void;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:681](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L681)

取消未保存输入的订阅：仍是 `true` 就补发 `false`。

#### Returns

`void`

#### Remarks

放在 `ngOnDestroy` 而不是 `DestroyRef` 回调：Angular 先调 `ngOnDestroy`，再清理模板监听与输出，
这时发出的 `false` 宿主还收得到。

#### Implementation of

`OnDestroy.ngOnDestroy`

---

### onBatchUpdated() \{#onbatchupdated\}

```ts
onBatchUpdated(mutations): void;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:817](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L817)

#### Parameters

| Parameter   | Type                                                                       |
| ----------- | -------------------------------------------------------------------------- |
| `mutations` | [`BatchChangeItem`](/api/rx-model-angular/interfaces/BatchChangeItem.md)[] |

#### Returns

`void`

---

### onCellChanged() \{#oncellchanged\}

```ts
onCellChanged(event): void;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:737](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L737)

#### Parameters

| Parameter | Type                                                                     |
| --------- | ------------------------------------------------------------------------ |
| `event`   | [`CellChangeEvent`](/api/rx-model-angular/interfaces/CellChangeEvent.md) |

#### Returns

`void`

---

### onFilterKeydown() \{#onfilterkeydown\}

```ts
onFilterKeydown(event): void;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:702](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L702)

筛选弹层快捷键：Ctrl / ⌘ + Enter 在任意位置应用筛选（条件都填完整时）。

#### Parameters

| Parameter | Type            |
| --------- | --------------- |
| `event`   | `KeyboardEvent` |

#### Returns

`void`

---

### onIconClicked() \{#oniconclicked\}

```ts
onIconClicked(event): Promise<void>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:767](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L767)

#### Parameters

| Parameter      | Type                                                                                                            |
| -------------- | --------------------------------------------------------------------------------------------------------------- |
| `event`        | \{ `name`: `string`; `record`: [`EntityTableRecord`](/api/rx-model-angular/interfaces/EntityTableRecord.md); \} |
| `event.name`   | `string`                                                                                                        |
| `event.record` | [`EntityTableRecord`](/api/rx-model-angular/interfaces/EntityTableRecord.md)                                    |

#### Returns

`Promise`&lt;`void`&gt;

---

### onKeydown() \{#onkeydown\}

```ts
onKeydown(e): void;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:710](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L710)

#### Parameters

| Parameter | Type            |
| --------- | --------------- |
| `e`       | `KeyboardEvent` |

#### Returns

`void`

---

### onM2mSelectionConfirmed() \{#onm2mselectionconfirmed\}

```ts
onM2mSelectionConfirmed(entities): void;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:888](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L888)

#### Parameters

| Parameter  | Type                                                                       |
| ---------- | -------------------------------------------------------------------------- |
| `entities` | [`EntityInstance`](/api/rx-model-angular/type-aliases/EntityInstance.md)[] |

#### Returns

`void`

---

### onQueryChange() \{#onquerychange\}

```ts
onQueryChange(query): void;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:728](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L728)

#### Parameters

| Parameter | Type                                                                           |
| --------- | ------------------------------------------------------------------------------ |
| `query`   | \| \{ `combinator`: `"and"` \| `"or"`; `rules`: `unknown`[]; \} \| `undefined` |

#### Returns

`void`

---

### onRowDeleted() \{#onrowdeleted\}

```ts
onRowDeleted(event): Promise<void>;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:813](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L813)

#### Parameters

| Parameter | Type                                                                         |
| --------- | ---------------------------------------------------------------------------- |
| `event`   | [`EntityTableRecord`](/api/rx-model-angular/interfaces/EntityTableRecord.md) |

#### Returns

`Promise`&lt;`void`&gt;

---

### onRowMoved() \{#onrowmoved\}

```ts
onRowMoved(move): void;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:932](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L932)

单行拖放：允许时按界面上的邻居落库重排，不允许或失败时把表格恢复原顺序（US-028）。

#### Parameters

| Parameter | Type                                                               |
| --------- | ------------------------------------------------------------------ |
| `move`    | [`RowMoveEvent`](/api/rx-model-angular/interfaces/RowMoveEvent.md) |

#### Returns

`void`

---

### onSortClicked() \{#onsortclicked\}

```ts
onSortClicked(event): void;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:952](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L952)

列头排序点击：驱动 cursor orderBy 重查（VTable 客户端排序已禁用）。

#### Parameters

| Parameter     | Type                                          |
| ------------- | --------------------------------------------- |
| `event`       | \{ `field`: `unknown`; `order`: `unknown`; \} |
| `event.field` | `unknown`                                     |
| `event.order` | `unknown`                                     |

#### Returns

`void`

---

### onValidationChange() \{#onvalidationchange\}

```ts
onValidationChange(result): void;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:732](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L732)

#### Parameters

| Parameter | Type                                                                       |
| --------- | -------------------------------------------------------------------------- |
| `result`  | [`ValidationResult`](/api/rx-model-angular/interfaces/ValidationResult.md) |

#### Returns

`void`

---

### onViewSettingsChange() \{#onviewsettingschange\}

```ts
onViewSettingsChange(value): void;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:945](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L945)

应用列表视图配置并同步手动排序约束。

#### Parameters

| Parameter | Type                                                                 |
| --------- | -------------------------------------------------------------------- |
| `value`   | [`ListViewState`](/api/rx-model-angular/interfaces/ListViewState.md) |

#### Returns

`void`

---

### openCreateDialog() \{#opencreatedialog\}

```ts
openCreateDialog(): void;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:829](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L829)

打开新建对话框：调用当下同步打开，表单数据在打开时快照（React / Vue 端 openCreateDialog 同语义）。

#### Returns

`void`

#### Remarks

新增被阻断（无创建权限或 `creationChain` 已含当前实体）或没有可填字段时为 no-op。

---

### openM2mSelectDialog() \{#openm2mselectdialog\}

```ts
openM2mSelectDialog(): void;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:868](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L868)

#### Returns

`void`

---

### redo() \{#redo\}

```ts
redo(): void;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:763](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L763)

#### Returns

`void`

---

### resetFilter() \{#resetfilter\}

```ts
resetFilter(): void;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:696](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L696)

#### Returns

`void`

---

### toggleFilterPopover() \{#togglefilterpopover\}

```ts
toggleFilterPopover(): void;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:687](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L687)

#### Returns

`void`

---

### undo() \{#undo\}

```ts
undo(): void;
```

Defined in: [rx-model-angular/src/entity-list/entity-list.component.ts:759](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-list/entity-list.component.ts#L759)

#### Returns

`void`
