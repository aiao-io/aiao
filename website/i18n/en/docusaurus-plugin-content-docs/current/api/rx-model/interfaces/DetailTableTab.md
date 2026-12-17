# DetailTableTab

Defined in: [rx-model/src/entity-detail/interfaces.ts:35](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-detail/interfaces.ts#L35)

表格标签配置（展示关联实体的关系数据）

## Extends

- [`DetailTabBase`](/api/rx-model/interfaces/DetailTabBase.md)

## Properties

### foreignKeyField? \{#foreignkeyfield\}

```ts
foreignKeyField?: string;
```

Defined in: [rx-model/src/entity-detail/interfaces.ts:47](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-detail/interfaces.ts#L47)

ONE_TO_MANY: 关联实体中指向当前实体的外键字段，如 'ownerId'

---

### key \{#key\}

```ts
key: string;
```

Defined in: [rx-model/src/entity-detail/interfaces.ts:17](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-detail/interfaces.ts#L17)

标签唯一标识

#### Inherited from

[`DetailTabBase`](/api/rx-model/interfaces/DetailTabBase.md).[`key`](/api/rx-model/interfaces/DetailTabBase.md#key)

---

### label \{#label\}

```ts
label: string;
```

Defined in: [rx-model/src/entity-detail/interfaces.ts:19](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-detail/interfaces.ts#L19)

标签显示名称

#### Inherited from

[`DetailTabBase`](/api/rx-model/interfaces/DetailTabBase.md).[`label`](/api/rx-model/interfaces/DetailTabBase.md#label)

---

### mappedProperty? \{#mappedproperty\}

```ts
mappedProperty?: string;
```

Defined in: [rx-model/src/entity-detail/interfaces.ts:49](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-detail/interfaces.ts#L49)

MANY_TO_MANY: 关联实体中指向当前实体的关系属性名，如 'orderItems'

---

### relatedEntityName \{#relatedentityname\}

```ts
relatedEntityName: string;
```

Defined in: [rx-model/src/entity-detail/interfaces.ts:41](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-detail/interfaces.ts#L41)

关联实体名

---

### relatedNamespace \{#relatednamespace\}

```ts
relatedNamespace: string;
```

Defined in: [rx-model/src/entity-detail/interfaces.ts:43](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-detail/interfaces.ts#L43)

关联实体命名空间

---

### relationKind \{#relationkind\}

```ts
relationKind: RelationKind;
```

Defined in: [rx-model/src/entity-detail/interfaces.ts:45](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-detail/interfaces.ts#L45)

关系类型

---

### relationName \{#relationname\}

```ts
relationName: string;
```

Defined in: [rx-model/src/entity-detail/interfaces.ts:39](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-detail/interfaces.ts#L39)

关系名

---

### type \{#type\}

```ts
type: 'table';
```

Defined in: [rx-model/src/entity-detail/interfaces.ts:37](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-detail/interfaces.ts#L37)

标签类型：表格

#### Overrides

[`DetailTabBase`](/api/rx-model/interfaces/DetailTabBase.md).[`type`](/api/rx-model/interfaces/DetailTabBase.md#type)
