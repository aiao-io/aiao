# FieldTreeNode

Defined in: [rx-model/src/query-builder/utils/field-tree.ts:30](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/utils/field-tree.ts#L30)

字段树节点（用于 CascadeSelect）

## Description

将扁平的 FieldMetadata[] 转换为树形结构，
以便 CascadeSelect 组件级联展示嵌套字段。

## Properties

### children? \{#children\}

```ts
children?: FieldTreeNode[];
```

Defined in: [rx-model/src/query-builder/utils/field-tree.ts:42](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/utils/field-tree.ts#L42)

子节点

---

### description? \{#description\}

```ts
description?: string;
```

Defined in: [rx-model/src/query-builder/utils/field-tree.ts:44](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/utils/field-tree.ts#L44)

字段描述

---

### displayName \{#displayname\}

```ts
displayName: string;
```

Defined in: [rx-model/src/query-builder/utils/field-tree.ts:36](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/utils/field-tree.ts#L36)

显示名称

---

### enum? \{#enum\}

```ts
enum?: unknown[];
```

Defined in: [rx-model/src/query-builder/utils/field-tree.ts:48](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/utils/field-tree.ts#L48)

枚举值

---

### isExistsOption? \{#isexistsoption\}

```ts
isExistsOption?: boolean;
```

Defined in: [rx-model/src/query-builder/utils/field-tree.ts:52](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/utils/field-tree.ts#L52)

是否是存在性检查选项（用于解决重复 key 问题）

---

### isNullCheckOption? \{#isnullcheckoption\}

```ts
isNullCheckOption?: boolean;
```

Defined in: [rx-model/src/query-builder/utils/field-tree.ts:54](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/utils/field-tree.ts#L54)

是否是空值检查选项（keyValue 字段的整体空值查询）

---

### isRelation \{#isrelation\}

```ts
isRelation: boolean;
```

Defined in: [rx-model/src/query-builder/utils/field-tree.ts:40](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/utils/field-tree.ts#L40)

是否是关系字段

---

### label \{#label\}

```ts
label: string;
```

Defined in: [rx-model/src/query-builder/utils/field-tree.ts:32](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/utils/field-tree.ts#L32)

当前层的字段名

---

### relationFields? \{#relationfields\}

```ts
relationFields?: FieldMetadata[];
```

Defined in: [rx-model/src/query-builder/utils/field-tree.ts:50](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/utils/field-tree.ts#L50)

关系目标实体的字段列表（用于 EXISTS 子查询）

---

### required? \{#required\}

```ts
required?: boolean;
```

Defined in: [rx-model/src/query-builder/utils/field-tree.ts:46](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/utils/field-tree.ts#L46)

是否必填

---

### type \{#type\}

```ts
type: PropertyType;
```

Defined in: [rx-model/src/query-builder/utils/field-tree.ts:38](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/utils/field-tree.ts#L38)

字段类型

---

### value \{#value\}

```ts
value: string;
```

Defined in: [rx-model/src/query-builder/utils/field-tree.ts:34](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/utils/field-tree.ts#L34)

完整路径（作为选中值）
