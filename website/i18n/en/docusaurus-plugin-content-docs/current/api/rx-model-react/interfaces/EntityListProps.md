# EntityListProps

Defined in: [rx-model-react/src/entity-list/entity-list.tsx:169](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-list/entity-list.tsx#L169)

[EntityList](/api/rx-model-react/functions/EntityList.md) 的 props。

## Properties

### actionsMaxWidth? \{#actionsmaxwidth\}

```ts
actionsMaxWidth?: string | number;
```

Defined in: [rx-model-react/src/entity-list/entity-list.tsx:175](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-list/entity-list.tsx#L175)

操作列最大宽度；初始宽度随按钮内容自动计算。

---

### alreadyLinkedIds? \{#alreadylinkedids\}

```ts
alreadyLinkedIds?: Set<string>;
```

Defined in: [rx-model-react/src/entity-list/entity-list.tsx:197](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-list/entity-list.tsx#L197)

已关联的实体 ID 集合（选择模式下过滤掉）。

---

### creationChain? \{#creationchain\}

```ts
creationChain?: string[];
```

Defined in: [rx-model-react/src/entity-list/entity-list.tsx:187](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-list/entity-list.tsx#L187)

创建链路中的实体类型（namespace:name），用于阻断循环创建。

---

### draftParentEntity? \{#draftparententity\}

```ts
draftParentEntity?: EntityInstance | null;
```

Defined in: [rx-model-react/src/entity-list/entity-list.tsx:183](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-list/entity-list.tsx#L183)

草稿父实体（级联新增场景）。

---

### editChain? \{#editchain\}

```ts
editChain?: string[];
```

Defined in: [rx-model-react/src/entity-list/entity-list.tsx:189](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-list/entity-list.tsx#L189)

已打开详情对话框的记录 id 栈（含祖先记录），防无限套娃。

---

### fixedFormData? \{#fixedformdata\}

```ts
fixedFormData?: EntityFormData;
```

Defined in: [rx-model-react/src/entity-list/entity-list.tsx:181](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-list/entity-list.tsx#L181)

预填充的外键数据（级联新增时传递给子实体对话框）。

---

### fixedQuery? \{#fixedquery\}

```ts
fixedQuery?: FilterQuery;
```

Defined in: [rx-model-react/src/entity-list/entity-list.tsx:177](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-list/entity-list.tsx#L177)

固定查询条件，与用户筛选条件做 AND 合并（用于关系属性过滤）。

---

### initialFilter? \{#initialfilter\}

```ts
initialFilter?: string;
```

Defined in: [rx-model-react/src/entity-list/entity-list.tsx:179](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-list/entity-list.tsx#L179)

外部导航传入的初始筛选条件（JSON 字符串）。

---

### mode? \{#mode\}

```ts
mode?: "select" | "default";
```

Defined in: [rx-model-react/src/entity-list/entity-list.tsx:195](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-list/entity-list.tsx#L195)

列表模式：default=普通列表, select=选择模式（带 checkbox 列）。

---

### name \{#name\}

```ts
name: string;
```

Defined in: [rx-model-react/src/entity-list/entity-list.tsx:173](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-list/entity-list.tsx#L173)

实体名（必填）。

---

### namespace \{#namespace\}

```ts
namespace: string;
```

Defined in: [rx-model-react/src/entity-list/entity-list.tsx:171](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-list/entity-list.tsx#L171)

实体命名空间（必填）。

---

### onDirtyChange? \{#ondirtychange\}

```ts
onDirtyChange?: (dirty) => void;
```

Defined in: [rx-model-react/src/entity-list/entity-list.tsx:214](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-list/entity-list.tsx#L214)

列表打开的新增 / 编辑表单是否有未保存输入，状态变化时触发。

#### Parameters

| Parameter | Type      |
| --------- | --------- |
| `dirty`   | `boolean` |

#### Returns

`void`

#### Remarks

未保存输入指对话框里还没点保存的表单取值（改回原值就不算），以及关系页签里嵌套列表的同类输入、
随父实体一起保存的本地草稿；判定在 `@aiao/rx-model` 的 `EntityDirtyTracker`，三端同一套规则。
只在状态真正变化时触发：保存成功、取消与关闭对话框都回到 `false`；组件卸载（含 StrictMode 回放、`<Activity>` 隐藏）时
仍是 `true` 就补发一次 `false`，重显时若仍有未保存输入再报 `true`，宿主不会停在 `true`。
宿主据此在离开页面前提示、在同步或切换前拦下，Angular / Vue 端对应 `dirtyChange` 输出与 `dirty-change` 事件。

---

### onSelectionCancelled? \{#onselectioncancelled\}

```ts
onSelectionCancelled?: () => void;
```

Defined in: [rx-model-react/src/entity-list/entity-list.tsx:203](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-list/entity-list.tsx#L203)

选择模式：取消选择时触发。

#### Returns

`void`

---

### onSelectionConfirmed? \{#onselectionconfirmed\}

```ts
onSelectionConfirmed?: (entities) => void;
```

Defined in: [rx-model-react/src/entity-list/entity-list.tsx:201](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-list/entity-list.tsx#L201)

选择模式：确认选择时触发，携带选中的实体实例。

#### Parameters

| Parameter  | Type                                                                     |
| ---------- | ------------------------------------------------------------------------ |
| `entities` | [`EntityInstance`](/api/rx-model-react/type-aliases/EntityInstance.md)[] |

#### Returns

`void`

---

### onViewEntity? \{#onviewentity\}

```ts
onViewEntity?: (record) => void;
```

Defined in: [rx-model-react/src/entity-list/entity-list.tsx:199](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-list/entity-list.tsx#L199)

点击「查看」按钮时触发，携带对应行记录。

#### Parameters

| Parameter | Type                                                                       |
| --------- | -------------------------------------------------------------------------- |
| `record`  | [`EntityTableRecord`](/api/rx-model-react/interfaces/EntityTableRecord.md) |

#### Returns

`void`

---

### parentEntity? \{#parententity\}

```ts
parentEntity?: EntityInstance | null;
```

Defined in: [rx-model-react/src/entity-list/entity-list.tsx:193](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-list/entity-list.tsx#L193)

父实体实例（用于 M2M 关系操作）。

---

### parentRelationName? \{#parentrelationname\}

```ts
parentRelationName?: string;
```

Defined in: [rx-model-react/src/entity-list/entity-list.tsx:185](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-list/entity-list.tsx#L185)

父实体上关系属性名（如 'children'）。

---

### relationFieldAction? \{#relationfieldaction\}

```ts
relationFieldAction?: (context) => ReactNode;
```

Defined in: [rx-model-react/src/entity-list/entity-list.tsx:216](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-list/entity-list.tsx#L216)

渲染新建表单中可编辑关联字段的扩展操作。

#### Parameters

| Parameter | Type                                                                                         |
| --------- | -------------------------------------------------------------------------------------------- |
| `context` | [`RelationFieldActionContext`](/api/rx-model-react/interfaces/RelationFieldActionContext.md) |

#### Returns

`ReactNode`

---

### relationKind? \{#relationkind\}

```ts
relationKind?: RelationKind;
```

Defined in: [rx-model-react/src/entity-list/entity-list.tsx:191](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-list/entity-list.tsx#L191)

关系类型（MANY_TO_MANY 时启用选择模式入口）。
