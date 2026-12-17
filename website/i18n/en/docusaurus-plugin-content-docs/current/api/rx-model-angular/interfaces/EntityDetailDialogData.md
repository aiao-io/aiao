# EntityDetailDialogData

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:59](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L59)

CDK Dialog 传入的数据结构

## Properties

### creationChain? \{#creationchain\}

```ts
creationChain?: string[];
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:76](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L76)

创建链路中的实体类型（namespace:name），用于阻断循环创建

---

### delegateSave? \{#delegatesave\}

```ts
delegateSave?: boolean;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:74](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L74)

委托保存：不创建草稿实体，仅 emit formSubmitted 让调用方处理

---

### editChain? \{#editchain\}

```ts
editChain?: string[];
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:67](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L67)

已打开详情对话框的记录 id 栈（含当前记录），关系 tab 列表据此阻断无限套娃

---

### entityId? \{#entityid\}

```ts
entityId?: string;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:65](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L65)

编辑模式：按 id 从 Repository 加载实体实例；缺省时表单数据为纯透传

---

### fixedFormData? \{#fixedformdata\}

```ts
fixedFormData?: EntityFormData;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:72](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L72)

预填充的外键数据（不可编辑），用于级联新增场景

---

### formData \{#formdata\}

```ts
formData: EntityFormData;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:62](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L62)

---

### formFields \{#formfields\}

```ts
formFields: FormFieldConfig[];
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:61](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L61)

---

### formMode \{#formmode\}

```ts
formMode: FormMode;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:63](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L63)

---

### metadata \{#metadata\}

```ts
metadata: EntityMetadata;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:60](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L60)

---

### relatedEntityProvider? \{#relatedentityprovider\}

```ts
relatedEntityProvider?: RelatedEntityProvider;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:68](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L68)

---

### relationFieldAction? \{#relationfieldaction\}

```ts
relationFieldAction?: TemplateRef<RelationFieldActionContext>;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:70](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L70)

渲染可编辑关联字段的扩展操作。
