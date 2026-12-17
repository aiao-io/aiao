# PropertyColumnConfig

Defined in: packages/rx-model/dist/entity-table/columns/column-utils.d.ts:22

构建属性列所需的配置

## Properties

### enumItems? \{#enumitems\}

```ts
enumItems?: readonly EnumItem[];
```

Defined in: packages/rx-model/dist/entity-table/columns/column-utils.d.ts:36

枚举项完整定义（type=enum 时使用，支持 text 国际化、icon 图标；优先级高于 enumValues）

---

### enumValues? \{#enumvalues\}

```ts
enumValues?: readonly string[];
```

Defined in: packages/rx-model/dist/entity-table/columns/column-utils.d.ts:34

枚举值列表（type=enum 时使用，不含图标/i18n 时的简短形式）

---

### field \{#field\}

```ts
field: string;
```

Defined in: packages/rx-model/dist/entity-table/columns/column-utils.d.ts:26

字段名（record 中的键）

---

### format? \{#format\}

```ts
format?: FieldFormat;
```

Defined in: packages/rx-model/dist/entity-table/columns/column-utils.d.ts:48

字段语义标注（决定展示形态与编辑器选择，不改变运行时值类型）

---

### i18n? \{#i18n\}

```ts
i18n?: ModelI18n;
```

Defined in: packages/rx-model/dist/entity-table/columns/column-utils.d.ts:24

组件翻译与格式化运行时。

---

### keyValueSchema? \{#keyvalueschema\}

```ts
keyValueSchema?: Record<string, KVSchemaEntry>;
```

Defined in: packages/rx-model/dist/entity-table/columns/column-utils.d.ts:44

keyValue 属性 Schema—定义允许的键以及对应的值类型

---

### nullable? \{#nullable\}

```ts
nullable?: boolean;
```

Defined in: packages/rx-model/dist/entity-table/columns/column-utils.d.ts:38

是否允许 null（type=enum 时使用）

---

### options? \{#options\}

```ts
options?: Readonly<Record<string, FieldOptionDisplay>>;
```

Defined in: packages/rx-model/dist/entity-table/columns/column-utils.d.ts:52

枚举/多选值的展示元数据（label / color / disabled），键是 `enum` 的子集

---

### readonly? \{#readonly\}

```ts
readonly?: boolean;
```

Defined in: packages/rx-model/dist/entity-table/columns/column-utils.d.ts:32

属性级只读：整列不挂编辑器（布尔列禁用开关），键盘切换、剪贴板粘贴、Delete 清空同样拒写

---

### relatedItems? \{#relateditems\}

```ts
relatedItems?: RelatedEntityItem[];
```

Defined in: packages/rx-model/dist/entity-table/columns/column-utils.d.ts:59

关联实体候选列表（oneToOne / manyToOne 类型使用）

每项包含 `id`（外键值）和 `displayName`（单元格显示文本）。
列更新时重新传入新列表即可刷新编辑器选项。

---

### relatedItemsProvider? \{#relateditemsprovider\}

```ts
relatedItemsProvider?: () => RelatedEntityItem[];
```

Defined in: packages/rx-model/dist/entity-table/columns/column-utils.d.ts:66

关联实体候选动态 provider（优先级高于 relatedItems）

每次单元格渲染或编辑器打开时调用，可返回最新的候选列表。
适合业务层需要运行时动态查询关联实体的场景。

#### Returns

[`RelatedEntityItem`](/api/rx-model-angular/interfaces/RelatedEntityItem.md)[]

---

### sort? \{#sort\}

```ts
sort?: boolean;
```

Defined in: packages/rx-model/dist/entity-table/columns/column-utils.d.ts:42

是否启用排序

---

### title? \{#title\}

```ts
title?: string;
```

Defined in: packages/rx-model/dist/entity-table/columns/column-utils.d.ts:28

列标题（默认用 field）

---

### type \{#type\}

```ts
type: string;
```

Defined in: packages/rx-model/dist/entity-table/columns/column-utils.d.ts:30

属性类型

---

### width? \{#width\}

```ts
width?: number | "auto";
```

Defined in: packages/rx-model/dist/entity-table/columns/column-utils.d.ts:40

列宽（默认 'auto'，uuid 类型默认 320）
