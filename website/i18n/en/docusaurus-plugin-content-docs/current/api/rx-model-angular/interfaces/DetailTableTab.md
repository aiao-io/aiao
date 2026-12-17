# DetailTableTab

Defined in: packages/rx-model/dist/entity-detail/interfaces.d.ts:27

表格标签配置（展示关联实体的关系数据）

## Extends

- [`DetailTabBase`](/api/rx-model-angular/interfaces/DetailTabBase.md)

## Properties

### foreignKeyField? \{#foreignkeyfield\}

```ts
foreignKeyField?: string;
```

Defined in: packages/rx-model/dist/entity-detail/interfaces.d.ts:39

ONE_TO_MANY: 关联实体中指向当前实体的外键字段，如 'ownerId'

---

### key \{#key\}

```ts
key: string;
```

Defined in: packages/rx-model/dist/entity-detail/interfaces.d.ts:11

标签唯一标识

#### Inherited from

[`DetailTabBase`](/api/rx-model-angular/interfaces/DetailTabBase.md).[`key`](/api/rx-model-angular/interfaces/DetailTabBase.md#key)

---

### label \{#label\}

```ts
label: string;
```

Defined in: packages/rx-model/dist/entity-detail/interfaces.d.ts:13

标签显示名称

#### Inherited from

[`DetailTabBase`](/api/rx-model-angular/interfaces/DetailTabBase.md).[`label`](/api/rx-model-angular/interfaces/DetailTabBase.md#label)

---

### mappedProperty? \{#mappedproperty\}

```ts
mappedProperty?: string;
```

Defined in: packages/rx-model/dist/entity-detail/interfaces.d.ts:41

MANY_TO_MANY: 关联实体中指向当前实体的关系属性名，如 'orderItems'

---

### relatedEntityName \{#relatedentityname\}

```ts
relatedEntityName: string;
```

Defined in: packages/rx-model/dist/entity-detail/interfaces.d.ts:33

关联实体名

---

### relatedNamespace \{#relatednamespace\}

```ts
relatedNamespace: string;
```

Defined in: packages/rx-model/dist/entity-detail/interfaces.d.ts:35

关联实体命名空间

---

### relationKind \{#relationkind\}

```ts
relationKind: RelationKind;
```

Defined in: packages/rx-model/dist/entity-detail/interfaces.d.ts:37

关系类型

---

### relationName \{#relationname\}

```ts
relationName: string;
```

Defined in: packages/rx-model/dist/entity-detail/interfaces.d.ts:31

关系名

---

### type \{#type\}

```ts
type: 'table';
```

Defined in: packages/rx-model/dist/entity-detail/interfaces.d.ts:29

标签类型：表格

#### Overrides

[`DetailTabBase`](/api/rx-model-angular/interfaces/DetailTabBase.md).[`type`](/api/rx-model-angular/interfaces/DetailTabBase.md#type)
