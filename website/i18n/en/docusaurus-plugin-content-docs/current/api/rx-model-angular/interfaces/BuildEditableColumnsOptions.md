# BuildEditableColumnsOptions

Defined in: packages/rx-model/dist/entity-table/columns/build-editable-columns.d.ts:13

构建可编辑列的选项

## Properties

### actionsMaxWidth? \{#actionsmaxwidth\}

```ts
actionsMaxWidth?: string | number;
```

Defined in: packages/rx-model/dist/entity-table/columns/build-editable-columns.d.ts:21

操作列最大宽度；初始宽度根据实际按钮内容自动计算。

---

### actionsTitle? \{#actionstitle\}

```ts
actionsTitle?: string;
```

Defined in: packages/rx-model/dist/entity-table/columns/build-editable-columns.d.ts:19

操作列标题（默认「操作」）

---

### createdAtTitle? \{#createdattitle\}

```ts
createdAtTitle?: string;
```

Defined in: packages/rx-model/dist/entity-table/columns/build-editable-columns.d.ts:27

创建时间列标题（默认「创建时间」）

---

### databaseScope? \{#databasescope\}

```ts
databaseScope?: string;
```

Defined in: packages/rx-model/dist/entity-table/columns/build-editable-columns.d.ts:43

本库所属的作用域键（`rx.grants.databaseScope`，US-039）：取库级作用域的实体的删除按它判，
口径见 `EntityCapabilityContext.databaseScope`

---

### deleteLabel? \{#deletelabel\}

```ts
deleteLabel?: string;
```

Defined in: packages/rx-model/dist/entity-table/columns/build-editable-columns.d.ts:23

删除按钮文案（默认「删除」）

---

### grants? \{#grants\}

```ts
grants?: AiaoRxGrantSnapshot;
```

Defined in: packages/rx-model/dist/entity-table/columns/build-editable-columns.d.ts:38

授权快照（`rx.grants.snapshot`，US-029）：规则形式的删除按行判定，见 [deriveRowCapabilities](/api/rx-model-angular/variables/deriveRowCapabilities.md)

#### Remarks

没传时规则形式的行一律不出删除。快照变了要重新构建列，操作列才会按新快照出图标。

---

### i18n? \{#i18n\}

```ts
i18n?: ModelI18n;
```

Defined in: packages/rx-model/dist/entity-table/columns/build-editable-columns.d.ts:15

组件翻译与格式化运行时。

---

### readOnly? \{#readonly\}

```ts
readOnly?: boolean;
```

Defined in: packages/rx-model/dist/entity-table/columns/build-editable-columns.d.ts:31

实体所在的实例是只读的（`rx.readOnly`）：所有列都不可编辑，操作列只剩查看

---

### relatedItemsProviderFactory? \{#relateditemsproviderfactory\}

```ts
relatedItemsProviderFactory?: RelatedItemsProviderFactory;
```

Defined in: packages/rx-model/dist/entity-table/columns/build-editable-columns.d.ts:17

关联实体候选 provider 工厂（按外键字段与关联实体名返回 provider）

---

### updatedAtTitle? \{#updatedattitle\}

```ts
updatedAtTitle?: string;
```

Defined in: packages/rx-model/dist/entity-table/columns/build-editable-columns.d.ts:29

更新时间列标题（默认「更新时间」）

---

### viewLabel? \{#viewlabel\}

```ts
viewLabel?: string;
```

Defined in: packages/rx-model/dist/entity-table/columns/build-editable-columns.d.ts:25

查看按钮文案（默认「查看」）
