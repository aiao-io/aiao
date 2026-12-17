# EntityDetailProps

Defined in: [rx-model-react/src/entity-detail/entity-detail.tsx:116](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-detail/entity-detail.tsx#L116)

[EntityDetail](/api/rx-model-react/functions/EntityDetail.md) 的 props（对话框数据 + 路由输入 + 事件回调）。

## Extends

- `Partial`&lt;[`EntityDetailDialogData`](/api/rx-model-react/interfaces/EntityDetailDialogData.md)&gt;

## Properties

### creationChain? \{#creationchain\}

```ts
creationChain?: string[];
```

Defined in: [rx-model-react/src/entity-detail/entity-detail.tsx:112](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-detail/entity-detail.tsx#L112)

创建链路中的实体类型（namespace:name），用于阻断循环创建

#### Inherited from

[`EntityDetailDialogData`](/api/rx-model-react/interfaces/EntityDetailDialogData.md).[`creationChain`](/api/rx-model-react/interfaces/EntityDetailDialogData.md#creationchain)

---

### delegateSave? \{#delegatesave\}

```ts
delegateSave?: boolean;
```

Defined in: [rx-model-react/src/entity-detail/entity-detail.tsx:110](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-detail/entity-detail.tsx#L110)

委托保存：不创建草稿实体，仅 emit formSubmitted 让调用方处理

#### Inherited from

[`EntityDetailDialogData`](/api/rx-model-react/interfaces/EntityDetailDialogData.md).[`delegateSave`](/api/rx-model-react/interfaces/EntityDetailDialogData.md#delegatesave)

---

### editChain? \{#editchain\}

```ts
editChain?: string[];
```

Defined in: [rx-model-react/src/entity-detail/entity-detail.tsx:102](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-detail/entity-detail.tsx#L102)

已打开详情对话框的记录 id 栈（含当前记录），关系 tab 列表据此阻断无限套娃

#### Inherited from

[`EntityDetailDialogData`](/api/rx-model-react/interfaces/EntityDetailDialogData.md).[`editChain`](/api/rx-model-react/interfaces/EntityDetailDialogData.md#editchain)

---

### entityId? \{#entityid\}

```ts
entityId?: string;
```

Defined in: [rx-model-react/src/entity-detail/entity-detail.tsx:100](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-detail/entity-detail.tsx#L100)

编辑模式：按 id 从 Repository 加载实体实例；缺省时表单数据为纯透传

#### Inherited from

[`EntityDetailDialogData`](/api/rx-model-react/interfaces/EntityDetailDialogData.md).[`entityId`](/api/rx-model-react/interfaces/EntityDetailDialogData.md#entityid)

---

### fixedFormData? \{#fixedformdata\}

```ts
fixedFormData?: EntityFormData;
```

Defined in: [rx-model-react/src/entity-detail/entity-detail.tsx:108](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-detail/entity-detail.tsx#L108)

预填充的外键数据（不可编辑），用于级联新增场景

#### Inherited from

[`EntityDetailDialogData`](/api/rx-model-react/interfaces/EntityDetailDialogData.md).[`fixedFormData`](/api/rx-model-react/interfaces/EntityDetailDialogData.md#fixedformdata)

---

### formData? \{#formdata\}

```ts
formData?: EntityFormData;
```

Defined in: [rx-model-react/src/entity-detail/entity-detail.tsx:97](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-detail/entity-detail.tsx#L97)

#### Inherited from

[`EntityDetailDialogData`](/api/rx-model-react/interfaces/EntityDetailDialogData.md).[`formData`](/api/rx-model-react/interfaces/EntityDetailDialogData.md#formdata)

---

### formFields? \{#formfields\}

```ts
formFields?: FormFieldConfig[];
```

Defined in: [rx-model-react/src/entity-detail/entity-detail.tsx:96](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-detail/entity-detail.tsx#L96)

#### Inherited from

[`EntityDetailDialogData`](/api/rx-model-react/interfaces/EntityDetailDialogData.md).[`formFields`](/api/rx-model-react/interfaces/EntityDetailDialogData.md#formfields)

---

### formMode? \{#formmode\}

```ts
formMode?: FormMode;
```

Defined in: [rx-model-react/src/entity-detail/entity-detail.tsx:98](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-detail/entity-detail.tsx#L98)

#### Inherited from

[`EntityDetailDialogData`](/api/rx-model-react/interfaces/EntityDetailDialogData.md).[`formMode`](/api/rx-model-react/interfaces/EntityDetailDialogData.md#formmode)

---

### metadata? \{#metadata\}

```ts
metadata?: Readonly<EntityMetadataType>;
```

Defined in: [rx-model-react/src/entity-detail/entity-detail.tsx:95](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-detail/entity-detail.tsx#L95)

#### Inherited from

[`EntityDetailDialogData`](/api/rx-model-react/interfaces/EntityDetailDialogData.md).[`metadata`](/api/rx-model-react/interfaces/EntityDetailDialogData.md#metadata)

---

### name? \{#name\}

```ts
name?: string;
```

Defined in: [rx-model-react/src/entity-detail/entity-detail.tsx:120](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-detail/entity-detail.tsx#L120)

实体名（路由输入通道）。

---

### namespace? \{#namespace\}

```ts
namespace?: string;
```

Defined in: [rx-model-react/src/entity-detail/entity-detail.tsx:118](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-detail/entity-detail.tsx#L118)

实体命名空间（路由输入通道；与 metadata 二选一）。

---

### onDirtyChange? \{#ondirtychange\}

```ts
onDirtyChange?: (dirty) => void;
```

Defined in: [rx-model-react/src/entity-detail/entity-detail.tsx:140](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-detail/entity-detail.tsx#L140)

是否有未保存输入，状态变化时触发。

#### Parameters

| Parameter | Type      |
| --------- | --------- |
| `dirty`   | `boolean` |

#### Returns

`void`

#### Remarks

未保存输入指表单里还没保存的取值（改回原值就不算），以及关系页签里嵌套列表报告的同类输入与本地草稿；
判定在 `@aiao/rx-model` 的 `EntityDirtyTracker`。保存成功、把输入交给宿主（`onFormSubmitted`）、取消，
以及编辑目标换了（换记录、换库、换模式，旧目标上的输入随表单一起作废）都回到 `false`；卸载时仍是 `true` 就补发 `false`。
实体列表据此汇总成自己的 `onDirtyChange`。

---

### onFieldChanged? \{#onfieldchanged\}

```ts
onFieldChanged?: (event) => void;
```

Defined in: [rx-model-react/src/entity-detail/entity-detail.tsx:128](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-detail/entity-detail.tsx#L128)

字段变更。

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

Defined in: [rx-model-react/src/entity-detail/entity-detail.tsx:126](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-detail/entity-detail.tsx#L126)

表单取消。

#### Returns

`void`

---

### onFormCreated? \{#onformcreated\}

```ts
onFormCreated?: (id) => void;
```

Defined in: [rx-model-react/src/entity-detail/entity-detail.tsx:124](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-detail/entity-detail.tsx#L124)

新记录实际保存成功后，返回记录 ID。

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `id`      | `string` |

#### Returns

`void`

---

### onFormSubmitted? \{#onformsubmitted\}

```ts
onFormSubmitted?: (data) => void;
```

Defined in: [rx-model-react/src/entity-detail/entity-detail.tsx:122](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-detail/entity-detail.tsx#L122)

表单提交。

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

Defined in: [rx-model-react/src/entity-detail/entity-detail.tsx:130](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-detail/entity-detail.tsx#L130)

校验失败。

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

Defined in: [rx-model-react/src/entity-detail/entity-detail.tsx:104](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-detail/entity-detail.tsx#L104)

关系字段下拉的候选来源；候选变化时传入新的 provider 才会重算（见 `EntityForm` 同名 prop）

#### Inherited from

[`EntityDetailDialogData`](/api/rx-model-react/interfaces/EntityDetailDialogData.md).[`relatedEntityProvider`](/api/rx-model-react/interfaces/EntityDetailDialogData.md#relatedentityprovider)

---

### relationFieldAction? \{#relationfieldaction\}

```ts
relationFieldAction?: (context) => ReactNode;
```

Defined in: [rx-model-react/src/entity-detail/entity-detail.tsx:106](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-detail/entity-detail.tsx#L106)

渲染可编辑关联字段的扩展操作。

#### Parameters

| Parameter | Type                                                                                         |
| --------- | -------------------------------------------------------------------------------------------- |
| `context` | [`RelationFieldActionContext`](/api/rx-model-react/interfaces/RelationFieldActionContext.md) |

#### Returns

`ReactNode`

#### Inherited from

[`EntityDetailDialogData`](/api/rx-model-react/interfaces/EntityDetailDialogData.md).[`relationFieldAction`](/api/rx-model-react/interfaces/EntityDetailDialogData.md#relationfieldaction)
