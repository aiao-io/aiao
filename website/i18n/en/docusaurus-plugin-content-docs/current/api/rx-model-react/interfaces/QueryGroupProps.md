# QueryGroupProps

Defined in: [rx-model-react/src/query-builder/query-group/query-group.tsx:140](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/query-group/query-group.tsx#L140)

[QueryGroup](/api/rx-model-react/functions/QueryGroup.md) 的 props。

## Properties

### allowCollapse? \{#allowcollapse\}

```ts
allowCollapse?: boolean;
```

Defined in: [rx-model-react/src/query-builder/query-group/query-group.tsx:154](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/query-group/query-group.tsx#L154)

是否允许展开/收起组，缺省 `true`。

---

### depth? \{#depth\}

```ts
depth?: number;
```

Defined in: [rx-model-react/src/query-builder/query-group/query-group.tsx:148](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/query-group/query-group.tsx#L148)

嵌套深度，缺省 `0`。

---

### dragDropHandler? \{#dragdrophandler\}

```ts
dragDropHandler?: QueryDragDropHandler;
```

Defined in: [rx-model-react/src/query-builder/query-group/query-group.tsx:152](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/query-group/query-group.tsx#L152)

拖拽状态管理器；缺省时不渲染拖拽手柄。

---

### errors? \{#errors\}

```ts
errors?: ValidationError[];
```

Defined in: [rx-model-react/src/query-builder/query-group/query-group.tsx:146](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/query-group/query-group.tsx#L146)

校验错误列表。

---

### fields \{#fields\}

```ts
fields: FieldMetadata[];
```

Defined in: [rx-model-react/src/query-builder/query-group/query-group.tsx:144](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/query-group/query-group.tsx#L144)

字段列表。

---

### group \{#group\}

```ts
group: UIRuleGroup;
```

Defined in: [rx-model-react/src/query-builder/query-group/query-group.tsx:142](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/query-group/query-group.tsx#L142)

规则组。

---

### maxDepth? \{#maxdepth\}

```ts
maxDepth?: number;
```

Defined in: [rx-model-react/src/query-builder/query-group/query-group.tsx:150](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/query-group/query-group.tsx#L150)

最大嵌套层级，缺省 `5`。

---

### onAddGroup? \{#onaddgroup\}

```ts
onAddGroup?: (parentId) => void;
```

Defined in: [rx-model-react/src/query-builder/query-group/query-group.tsx:158](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/query-group/query-group.tsx#L158)

添加子组。

#### Parameters

| Parameter  | Type     |
| ---------- | -------- |
| `parentId` | `string` |

#### Returns

`void`

---

### onAddRule? \{#onaddrule\}

```ts
onAddRule?: (event) => void;
```

Defined in: [rx-model-react/src/query-builder/query-group/query-group.tsx:156](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/query-group/query-group.tsx#L156)

添加规则。

#### Parameters

| Parameter        | Type                                                                                                            |
| ---------------- | --------------------------------------------------------------------------------------------------------------- |
| `event`          | \{ `parentId`: `string`; `rule`: `Omit`&lt;[`UIRule`](/api/rx-model-react/interfaces/UIRule.md), `"id"`&gt;; \} |
| `event.parentId` | `string`                                                                                                        |
| `event.rule`     | `Omit`&lt;[`UIRule`](/api/rx-model-react/interfaces/UIRule.md), `"id"`&gt;                                      |

#### Returns

`void`

---

### onRemoveItem? \{#onremoveitem\}

```ts
onRemoveItem?: (id) => void;
```

Defined in: [rx-model-react/src/query-builder/query-group/query-group.tsx:160](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/query-group/query-group.tsx#L160)

删除规则或组。

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `id`      | `string` |

#### Returns

`void`

---

### onUpdateCombinator? \{#onupdatecombinator\}

```ts
onUpdateCombinator?: (event) => void;
```

Defined in: [rx-model-react/src/query-builder/query-group/query-group.tsx:164](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/query-group/query-group.tsx#L164)

更新组合器。

#### Parameters

| Parameter          | Type                                                   |
| ------------------ | ------------------------------------------------------ |
| `event`            | \{ `combinator`: `"and"` \| `"or"`; `id`: `string`; \} |
| `event.combinator` | `"and"` \| `"or"`                                      |
| `event.id`         | `string`                                               |

#### Returns

`void`

---

### onUpdateRule? \{#onupdaterule\}

```ts
onUpdateRule?: (event) => void;
```

Defined in: [rx-model-react/src/query-builder/query-group/query-group.tsx:162](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/query-group/query-group.tsx#L162)

更新规则。

#### Parameters

| Parameter       | Type                                                                                                    |
| --------------- | ------------------------------------------------------------------------------------------------------- |
| `event`         | \{ `id`: `string`; `updates`: `Partial`&lt;[`UIRule`](/api/rx-model-react/interfaces/UIRule.md)&gt;; \} |
| `event.id`      | `string`                                                                                                |
| `event.updates` | `Partial`&lt;[`UIRule`](/api/rx-model-react/interfaces/UIRule.md)&gt;                                   |

#### Returns

`void`
