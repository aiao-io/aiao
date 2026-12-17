# EntityCapabilities

Defined in: [rx-model/src/entity-capabilities.ts:28](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-capabilities.ts#L28)

实体在公开写入口上允许的界面操作

## Properties

### canCreate \{#cancreate\}

```ts
readonly canCreate: boolean;
```

Defined in: [rx-model/src/entity-capabilities.ts:30](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-capabilities.ts#L30)

可新增：`create` 为 `'both'`；规则形式时快照里有一个带该前缀的作用域有所需权限

---

### canDelete \{#candelete\}

```ts
readonly canDelete: boolean;
```

Defined in: [rx-model/src/entity-capabilities.ts:34](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-capabilities.ts#L34)

已有行可删除：`delete` 为 `'both'`；规则形式时同上

---

### canEdit \{#canedit\}

```ts
readonly canEdit: boolean;
```

Defined in: [rx-model/src/entity-capabilities.ts:32](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-capabilities.ts#L32)

已有行可编辑：`update` 为 `'both'`；规则形式时同上（具体哪一行可编辑见 [deriveRowCapabilities](/api/rx-model/functions/deriveRowCapabilities.md)）
