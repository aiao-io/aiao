# FieldTreeNode

Defined in: packages/rx-model/dist/query-builder/utils/field-tree.d.ts:10

字段树节点（用于 CascadeSelect）

## Description

将扁平的 FieldMetadata[] 转换为树形结构，
以便 CascadeSelect 组件级联展示嵌套字段。

## Properties

### children? \{#children\}

```ts
children?: FieldTreeNode[];
```

Defined in: packages/rx-model/dist/query-builder/utils/field-tree.d.ts:22

子节点

---

### description? \{#description\}

```ts
description?: string;
```

Defined in: packages/rx-model/dist/query-builder/utils/field-tree.d.ts:24

字段描述

---

### displayName \{#displayname\}

```ts
displayName: string;
```

Defined in: packages/rx-model/dist/query-builder/utils/field-tree.d.ts:16

显示名称

---

### enum? \{#enum\}

```ts
enum?: unknown[];
```

Defined in: packages/rx-model/dist/query-builder/utils/field-tree.d.ts:28

枚举值

---

### isExistsOption? \{#isexistsoption\}

```ts
isExistsOption?: boolean;
```

Defined in: packages/rx-model/dist/query-builder/utils/field-tree.d.ts:32

是否是存在性检查选项（用于解决重复 key 问题）

---

### isNullCheckOption? \{#isnullcheckoption\}

```ts
isNullCheckOption?: boolean;
```

Defined in: packages/rx-model/dist/query-builder/utils/field-tree.d.ts:34

是否是空值检查选项（keyValue 字段的整体空值查询）

---

### isRelation \{#isrelation\}

```ts
isRelation: boolean;
```

Defined in: packages/rx-model/dist/query-builder/utils/field-tree.d.ts:20

是否是关系字段

---

### label \{#label\}

```ts
label: string;
```

Defined in: packages/rx-model/dist/query-builder/utils/field-tree.d.ts:12

当前层的字段名

---

### relationFields? \{#relationfields\}

```ts
relationFields?: FieldMetadata[];
```

Defined in: packages/rx-model/dist/query-builder/utils/field-tree.d.ts:30

关系目标实体的字段列表（用于 EXISTS 子查询）

---

### required? \{#required\}

```ts
required?: boolean;
```

Defined in: packages/rx-model/dist/query-builder/utils/field-tree.d.ts:26

是否必填

---

### type \{#type\}

```ts
type: PropertyType;
```

Defined in: packages/rx-model/dist/query-builder/utils/field-tree.d.ts:18

字段类型

---

### value \{#value\}

```ts
value: string;
```

Defined in: packages/rx-model/dist/query-builder/utils/field-tree.d.ts:14

完整路径（作为选中值）
