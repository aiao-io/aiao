# EntityDetailDialogData

Defined in: [rx-model-vue/src/entity-detail/entity-detail-types.ts:9](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-vue/src/entity-detail/entity-detail-types.ts#L9)

详情对话框传入的数据结构（对齐 Angular 侧 CDK Dialog 的 `EntityDetailDialogData`）。

在 Vue 中，对话框宿主把这些字段展开为 [EntityDetail](/api/rx-model-vue/variables/EntityList.md) 的 props 传入。

## Properties

### creationChain? \{#creationchain\}

```ts
creationChain?: string[];
```

Defined in: [rx-model-vue/src/entity-detail/entity-detail-types.ts:29](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-vue/src/entity-detail/entity-detail-types.ts#L29)

创建链路中的实体类型（namespace:name），用于阻断循环创建

---

### delegateSave? \{#delegatesave\}

```ts
delegateSave?: boolean;
```

Defined in: [rx-model-vue/src/entity-detail/entity-detail-types.ts:27](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-vue/src/entity-detail/entity-detail-types.ts#L27)

委托保存：不创建草稿实体，仅 emit formSubmitted 让调用方处理

---

### editChain? \{#editchain\}

```ts
editChain?: string[];
```

Defined in: [rx-model-vue/src/entity-detail/entity-detail-types.ts:21](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-vue/src/entity-detail/entity-detail-types.ts#L21)

已打开详情对话框的记录 id 栈（含当前记录），关系 tab 列表据此阻断无限套娃

---

### entityId? \{#entityid\}

```ts
entityId?: string;
```

Defined in: [rx-model-vue/src/entity-detail/entity-detail-types.ts:19](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-vue/src/entity-detail/entity-detail-types.ts#L19)

编辑模式：按 id 从 Repository 加载实体实例；缺省时表单数据为纯透传

---

### fixedFormData? \{#fixedformdata\}

```ts
fixedFormData?: EntityFormData;
```

Defined in: [rx-model-vue/src/entity-detail/entity-detail-types.ts:25](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-vue/src/entity-detail/entity-detail-types.ts#L25)

预填充的外键数据（不可编辑），用于级联新增场景

---

### formData \{#formdata\}

```ts
formData: EntityFormData;
```

Defined in: [rx-model-vue/src/entity-detail/entity-detail-types.ts:15](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-vue/src/entity-detail/entity-detail-types.ts#L15)

表单数据

---

### formFields \{#formfields\}

```ts
formFields: FormFieldConfig[];
```

Defined in: [rx-model-vue/src/entity-detail/entity-detail-types.ts:13](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-vue/src/entity-detail/entity-detail-types.ts#L13)

表单字段配置

---

### formMode \{#formmode\}

```ts
formMode: FormMode;
```

Defined in: [rx-model-vue/src/entity-detail/entity-detail-types.ts:17](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-vue/src/entity-detail/entity-detail-types.ts#L17)

表单模式

---

### metadata \{#metadata\}

```ts
metadata: EntityMetadata;
```

Defined in: [rx-model-vue/src/entity-detail/entity-detail-types.ts:11](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-vue/src/entity-detail/entity-detail-types.ts#L11)

实体元数据

---

### relatedEntityProvider? \{#relatedentityprovider\}

```ts
relatedEntityProvider?: RelatedEntityProvider;
```

Defined in: [rx-model-vue/src/entity-detail/entity-detail-types.ts:23](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-vue/src/entity-detail/entity-detail-types.ts#L23)

关系实体候选提供者
