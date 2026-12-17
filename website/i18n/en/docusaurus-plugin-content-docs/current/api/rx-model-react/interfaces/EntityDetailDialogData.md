# EntityDetailDialogData

Defined in: [rx-model-react/src/entity-detail/entity-detail.tsx:94](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-detail/entity-detail.tsx#L94)

CDK Dialog 传入的数据结构（React 侧 = EntityDetail 的 props）。

## Properties

### creationChain? \{#creationchain\}

```ts
creationChain?: string[];
```

Defined in: [rx-model-react/src/entity-detail/entity-detail.tsx:112](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-detail/entity-detail.tsx#L112)

创建链路中的实体类型（namespace:name），用于阻断循环创建

---

### delegateSave? \{#delegatesave\}

```ts
delegateSave?: boolean;
```

Defined in: [rx-model-react/src/entity-detail/entity-detail.tsx:110](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-detail/entity-detail.tsx#L110)

委托保存：不创建草稿实体，仅 emit formSubmitted 让调用方处理

---

### editChain? \{#editchain\}

```ts
editChain?: string[];
```

Defined in: [rx-model-react/src/entity-detail/entity-detail.tsx:102](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-detail/entity-detail.tsx#L102)

已打开详情对话框的记录 id 栈（含当前记录），关系 tab 列表据此阻断无限套娃

---

### entityId? \{#entityid\}

```ts
entityId?: string;
```

Defined in: [rx-model-react/src/entity-detail/entity-detail.tsx:100](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-detail/entity-detail.tsx#L100)

编辑模式：按 id 从 Repository 加载实体实例；缺省时表单数据为纯透传

---

### fixedFormData? \{#fixedformdata\}

```ts
fixedFormData?: EntityFormData;
```

Defined in: [rx-model-react/src/entity-detail/entity-detail.tsx:108](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-detail/entity-detail.tsx#L108)

预填充的外键数据（不可编辑），用于级联新增场景

---

### formData \{#formdata\}

```ts
formData: EntityFormData;
```

Defined in: [rx-model-react/src/entity-detail/entity-detail.tsx:97](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-detail/entity-detail.tsx#L97)

---

### formFields \{#formfields\}

```ts
formFields: FormFieldConfig[];
```

Defined in: [rx-model-react/src/entity-detail/entity-detail.tsx:96](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-detail/entity-detail.tsx#L96)

---

### formMode \{#formmode\}

```ts
formMode: FormMode;
```

Defined in: [rx-model-react/src/entity-detail/entity-detail.tsx:98](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-detail/entity-detail.tsx#L98)

---

### metadata \{#metadata\}

```ts
metadata: EntityMetadata;
```

Defined in: [rx-model-react/src/entity-detail/entity-detail.tsx:95](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-detail/entity-detail.tsx#L95)

---

### relatedEntityProvider? \{#relatedentityprovider\}

```ts
relatedEntityProvider?: RelatedEntityProvider;
```

Defined in: [rx-model-react/src/entity-detail/entity-detail.tsx:104](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-detail/entity-detail.tsx#L104)

关系字段下拉的候选来源；候选变化时传入新的 provider 才会重算（见 `EntityForm` 同名 prop）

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
