# EntityFormProps

Defined in: [rx-model-react/src/entity-form/entity-form.tsx:40](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-form/entity-form.tsx#L40)

[EntityForm](/api/rx-model-react/functions/EntityForm.md) 的 props。

## Properties

### data \{#data\}

```ts
data: EntityFormData;
```

Defined in: [rx-model-react/src/entity-form/entity-form.tsx:44](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-form/entity-form.tsx#L44)

表单数据（字段名 → 值）。

---

### fieldErrors? \{#fielderrors\}

```ts
fieldErrors?: readonly FormFieldValidationError[];
```

Defined in: [rx-model-react/src/entity-form/entity-form.tsx:46](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-form/entity-form.tsx#L46)

要在对应控件旁显示的字段错误。

---

### fields \{#fields\}

```ts
fields: FormFieldConfig[];
```

Defined in: [rx-model-react/src/entity-form/entity-form.tsx:42](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-form/entity-form.tsx#L42)

表单字段配置。

---

### mode? \{#mode\}

```ts
mode?: FormMode;
```

Defined in: [rx-model-react/src/entity-form/entity-form.tsx:48](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-form/entity-form.tsx#L48)

表单模式（view / edit / create），缺省 `view`。

---

### onFieldChanged? \{#onfieldchanged\}

```ts
onFieldChanged?: (event) => void;
```

Defined in: [rx-model-react/src/entity-form/entity-form.tsx:63](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-form/entity-form.tsx#L63)

字段值变更。

#### Parameters

| Parameter | Type                                                                             |
| --------- | -------------------------------------------------------------------------------- |
| `event`   | [`FormFieldChangeEvent`](/api/rx-model-react/interfaces/FormFieldChangeEvent.md) |

#### Returns

`void`

---

### onFormCancelled? \{#onformcancelled\}

```ts
onFormCancelled?: () => void;
```

Defined in: [rx-model-react/src/entity-form/entity-form.tsx:67](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-form/entity-form.tsx#L67)

取消（本地数据重置为最近一次输入）。

#### Returns

`void`

---

### onFormSubmitted? \{#onformsubmitted\}

```ts
onFormSubmitted?: (data) => void;
```

Defined in: [rx-model-react/src/entity-form/entity-form.tsx:65](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-form/entity-form.tsx#L65)

校验通过后的提交。

#### Parameters

| Parameter | Type                                                                 |
| --------- | -------------------------------------------------------------------- |
| `data`    | [`EntityFormData`](/api/rx-model-react/interfaces/EntityFormData.md) |

#### Returns

`void`

---

### onValidationErrors? \{#onvalidationerrors\}

```ts
onValidationErrors?: (result) => void;
```

Defined in: [rx-model-react/src/entity-form/entity-form.tsx:69](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-form/entity-form.tsx#L69)

校验失败（解析失败或提交校验失败）。

#### Parameters

| Parameter | Type                                                                             |
| --------- | -------------------------------------------------------------------------------- |
| `result`  | [`FormValidationResult`](/api/rx-model-react/interfaces/FormValidationResult.md) |

#### Returns

`void`

---

### relatedEntityProvider? \{#relatedentityprovider\}

```ts
relatedEntityProvider?: RelatedEntityProvider;
```

Defined in: [rx-model-react/src/entity-form/entity-form.tsx:55](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-form/entity-form.tsx#L55)

关联实体候选提供者（关系字段下拉数据源）。

#### Remarks

候选按 provider 实例缓存：候选数据变化时传入一个新的 provider 才会重算下拉
（`EntityList` 随关联列表资源的每次发射换新）。

---

### relationFieldAction? \{#relationfieldaction\}

```ts
relationFieldAction?: (context) => ReactNode;
```

Defined in: [rx-model-react/src/entity-form/entity-form.tsx:57](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-form/entity-form.tsx#L57)

渲染可编辑关联字段的扩展操作。

#### Parameters

| Parameter | Type                                                                                         |
| --------- | -------------------------------------------------------------------------------------------- |
| `context` | [`RelationFieldActionContext`](/api/rx-model-react/interfaces/RelationFieldActionContext.md) |

#### Returns

`ReactNode`

---

### showActions? \{#showactions\}

```ts
showActions?: boolean;
```

Defined in: [rx-model-react/src/entity-form/entity-form.tsx:59](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-form/entity-form.tsx#L59)

是否渲染保存 / 取消按钮，缺省 `true`。

---

### submitDisabled? \{#submitdisabled\}

```ts
submitDisabled?: boolean;
```

Defined in: [rx-model-react/src/entity-form/entity-form.tsx:61](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-form/entity-form.tsx#L61)

保存按钮不可用（如写入冲突还有字段待选，US-547）；为真时回车也不提交。缺省 `false`。
