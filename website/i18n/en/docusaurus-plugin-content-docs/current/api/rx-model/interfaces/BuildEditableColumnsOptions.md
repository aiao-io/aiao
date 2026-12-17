# BuildEditableColumnsOptions

Defined in: [rx-model/src/entity-table/columns/build-editable-columns.ts:34](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/columns/build-editable-columns.ts#L34)

构建可编辑列的选项

## Properties

### actionsMaxWidth? \{#actionsmaxwidth\}

```ts
actionsMaxWidth?: string | number;
```

Defined in: [rx-model/src/entity-table/columns/build-editable-columns.ts:42](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/columns/build-editable-columns.ts#L42)

操作列最大宽度；初始宽度根据实际按钮内容自动计算。

---

### actionsTitle? \{#actionstitle\}

```ts
actionsTitle?: string;
```

Defined in: [rx-model/src/entity-table/columns/build-editable-columns.ts:40](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/columns/build-editable-columns.ts#L40)

操作列标题（默认「操作」）

---

### createdAtTitle? \{#createdattitle\}

```ts
createdAtTitle?: string;
```

Defined in: [rx-model/src/entity-table/columns/build-editable-columns.ts:48](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/columns/build-editable-columns.ts#L48)

创建时间列标题（默认「创建时间」）

---

### databaseScope? \{#databasescope\}

```ts
databaseScope?: string;
```

Defined in: [rx-model/src/entity-table/columns/build-editable-columns.ts:64](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/columns/build-editable-columns.ts#L64)

本库所属的作用域键（`rx.grants.databaseScope`，US-039）：取库级作用域的实体的删除按它判，
口径见 `EntityCapabilityContext.databaseScope`

---

### deleteLabel? \{#deletelabel\}

```ts
deleteLabel?: string;
```

Defined in: [rx-model/src/entity-table/columns/build-editable-columns.ts:44](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/columns/build-editable-columns.ts#L44)

删除按钮文案（默认「删除」）

---

### grants? \{#grants\}

```ts
grants?: AiaoRxGrantSnapshot;
```

Defined in: [rx-model/src/entity-table/columns/build-editable-columns.ts:59](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/columns/build-editable-columns.ts#L59)

授权快照（`rx.grants.snapshot`，US-029）：规则形式的删除按行判定，见 [deriveRowCapabilities](/api/rx-model/functions/deriveRowCapabilities.md)

#### Remarks

没传时规则形式的行一律不出删除。快照变了要重新构建列，操作列才会按新快照出图标。

---

### i18n? \{#i18n\}

```ts
i18n?: ModelI18n;
```

Defined in: [rx-model/src/entity-table/columns/build-editable-columns.ts:36](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/columns/build-editable-columns.ts#L36)

组件翻译与格式化运行时。

---

### readOnly? \{#readonly\}

```ts
readOnly?: boolean;
```

Defined in: [rx-model/src/entity-table/columns/build-editable-columns.ts:52](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/columns/build-editable-columns.ts#L52)

实体所在的实例是只读的（`rx.readOnly`）：所有列都不可编辑，操作列只剩查看

---

### relatedItemsProviderFactory? \{#relateditemsproviderfactory\}

```ts
relatedItemsProviderFactory?: RelatedItemsProviderFactory;
```

Defined in: [rx-model/src/entity-table/columns/build-editable-columns.ts:38](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/columns/build-editable-columns.ts#L38)

关联实体候选 provider 工厂（按外键字段与关联实体名返回 provider）

---

### updatedAtTitle? \{#updatedattitle\}

```ts
updatedAtTitle?: string;
```

Defined in: [rx-model/src/entity-table/columns/build-editable-columns.ts:50](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/columns/build-editable-columns.ts#L50)

更新时间列标题（默认「更新时间」）

---

### viewLabel? \{#viewlabel\}

```ts
viewLabel?: string;
```

Defined in: [rx-model/src/entity-table/columns/build-editable-columns.ts:46](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/columns/build-editable-columns.ts#L46)

查看按钮文案（默认「查看」）
