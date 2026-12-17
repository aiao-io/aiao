# EntityTableRecord

Defined in: [rx-model/src/entity-table/interfaces.ts:10](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/interfaces.ts#L10)

通用实体表记录基础接口

业务层扩展此接口添加领域字段。
`_` 前缀字段为内部元数据，不会被剪贴板/编辑操作处理。

## Indexable

```ts
[key: string]: unknown
```

记录字段值（字段名 → 值）

## Properties

### \_isAddRow? \{#_isaddrow\}

```ts
_isAddRow?: boolean;
```

Defined in: [rx-model/src/entity-table/interfaces.ts:16](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/interfaces.ts#L16)

新增模板行

---

### \_readonly? \{#_readonly\}

```ts
_readonly?: boolean;
```

Defined in: [rx-model/src/entity-table/interfaces.ts:14](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/interfaces.ts#L14)

只读行（不可编辑、不可拖拽、不可删除）

---

### children? \{#children\}

```ts
children?: EntityTableRecord[];
```

Defined in: [rx-model/src/entity-table/interfaces.ts:18](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/interfaces.ts#L18)

树结构子节点

---

### hierarchyState? \{#hierarchystate\}

```ts
hierarchyState?: "expand" | "collapse";
```

Defined in: [rx-model/src/entity-table/interfaces.ts:20](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/interfaces.ts#L20)

VTable 树节点展开状态
