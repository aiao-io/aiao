# ITreeEntity

Defined in: [rx-plugin-tree/src/entity/tree-entity.interface.ts:8](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-tree/src/entity/tree-entity.interface.ts#L8)

实体基础接口
定义所有实体共有的基本属性，为了能更好地与远程数据同步
所有实体类都应该实现这个接口

## Extends

- [`IEntity`](/api/rx/interfaces/IEntity.md)

## Extended by

- [`ISortableTreeEntity`](/api/rx-plugin-tree/interfaces/ISortableTreeEntity.md)

## Properties

### createdAt \{#createdat\}

```ts
createdAt: Date;
```

Defined in: packages/rx/dist/entity/entity.interface.d.ts:112

创建时间

#### Inherited from

[`IEntity`](/api/rx/interfaces/IEntity.md).[`createdAt`](/api/rx/interfaces/IEntity.md#createdat)

---

### createdBy? \{#createdby\}

```ts
createdBy?: string | null;
```

Defined in: packages/rx/dist/entity/entity.interface.d.ts:120

创建人

#### Inherited from

[`IEntity`](/api/rx/interfaces/IEntity.md).[`createdBy`](/api/rx/interfaces/IEntity.md#createdby)

---

### hasChildren? \{#haschildren\}

```ts
hasChildren?: boolean | null;
```

Defined in: [rx-plugin-tree/src/entity/tree-entity.interface.ts:19](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-tree/src/entity/tree-entity.interface.ts#L19)

是否有子节点。由 `TreeAdjacencyListEntityBase` 的计算属性自动填充，应用层只读。
未启用 `features.tree.hasChildren` 的实体此字段为 `null`。

---

### id \{#id\}

```ts
id: AiaoRxEntityId;
```

Defined in: packages/rx/dist/entity/entity.interface.d.ts:108

id

#### Inherited from

[`IEntity`](/api/rx/interfaces/IEntity.md).[`id`](/api/rx/interfaces/IEntity.md#id)

---

### parentId? \{#parentid\}

```ts
parentId?: AiaoRxEntityId | null;
```

Defined in: [rx-plugin-tree/src/entity/tree-entity.interface.ts:14](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-tree/src/entity/tree-entity.interface.ts#L14)

父节点主键。与 [IEntity.id](#id) 同属 [AiaoRxEntityId](/api/rx/type-aliases/AiaoRxEntityId.md) 域 ——
一棵树的 `parentId` 指向的正是另一个节点的 `id`，两者必须允许同样的类型
（`string | number | bigint`），否则数值主键的树在类型层根本无法表达。

---

### updatedAt \{#updatedat\}

```ts
updatedAt: Date;
```

Defined in: packages/rx/dist/entity/entity.interface.d.ts:116

更新时间

#### Inherited from

[`IEntity`](/api/rx/interfaces/IEntity.md).[`updatedAt`](/api/rx/interfaces/IEntity.md#updatedat)

---

### updatedBy? \{#updatedby\}

```ts
updatedBy?: string | null;
```

Defined in: packages/rx/dist/entity/entity.interface.d.ts:124

更新人

#### Inherited from

[`IEntity`](/api/rx/interfaces/IEntity.md).[`updatedBy`](/api/rx/interfaces/IEntity.md#updatedby)
