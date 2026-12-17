# EntityCapabilities

Defined in: packages/rx-model/dist/entity-capabilities.d.ts:5

实体在公开写入口上允许的界面操作

## Properties

### canCreate \{#cancreate\}

```ts
readonly canCreate: boolean;
```

Defined in: packages/rx-model/dist/entity-capabilities.d.ts:7

可新增：`create` 为 `'both'`；规则形式时快照里有一个带该前缀的作用域有所需权限

---

### canDelete \{#candelete\}

```ts
readonly canDelete: boolean;
```

Defined in: packages/rx-model/dist/entity-capabilities.d.ts:11

已有行可删除：`delete` 为 `'both'`；规则形式时同上

---

### canEdit \{#canedit\}

```ts
readonly canEdit: boolean;
```

Defined in: packages/rx-model/dist/entity-capabilities.d.ts:9

已有行可编辑：`update` 为 `'both'`；规则形式时同上（具体哪一行可编辑见 [deriveRowCapabilities](/api/rx-model-angular/variables/deriveRowCapabilities.md)）
