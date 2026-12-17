# EntityForeignKeyMetadataOptions

Defined in: [rx/src/entity/property-types.interface.ts:584](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/property-types.interface.ts#L584)

实体级外键约束。

## Remarks

关系元数据负责单列外键；跨列业务不变量用本配置声明。`properties` 与
`mappedProperties` 按位置一一对应，引用端必须有匹配的唯一索引。

## Extends

- [`ICascadeOptions`](/api/rx/interfaces/ICascadeOptions.md)

## Properties

### mappedEntity \{#mappedentity\}

```ts
mappedEntity: Capitalize<string>;
```

Defined in: [rx/src/entity/property-types.interface.ts:590](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/property-types.interface.ts#L590)

被引用实体。

---

### mappedNamespace? \{#mappednamespace\}

```ts
mappedNamespace?: Lowercase<string>;
```

Defined in: [rx/src/entity/property-types.interface.ts:592](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/property-types.interface.ts#L592)

被引用实体命名空间，默认继承当前实体命名空间。

---

### mappedProperties \{#mappedproperties\}

```ts
mappedProperties: [string, ...string[]];
```

Defined in: [rx/src/entity/property-types.interface.ts:594](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/property-types.interface.ts#L594)

被引用实体的属性或关系 ID 字段。

---

### name \{#name\}

```ts
name: Uncapitalize<string>;
```

Defined in: [rx/src/entity/property-types.interface.ts:586](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/property-types.interface.ts#L586)

约束名。

---

### onDelete? \{#ondelete\}

```ts
onDelete?:
  | "NO ACTION"
  | "RESTRICT"
  | "CASCADE"
  | "SET NULL"
  | "SET DEFAULT"
  | OnDeleteAction;
```

Defined in: [rx/src/entity/relation-types.interface.ts:182](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/relation-types.interface.ts#L182)

删除时的级联行为
定义删除父表记录时如何处理子表的外键

#### Example

```typescript
// 删除用户时级联删除订单
onDelete: OnDeleteAction.CASCADE;

// 删除分类时将产品的分类ID设为NULL
onDelete: OnDeleteAction.SET_NULL;

// 如果有订单则不允许删除用户
onDelete: OnDeleteAction.RESTRICT;
```

#### Default

```ts
根据关系类型自动推断;
```

#### Inherited from

[`ICascadeOptions`](/api/rx/interfaces/ICascadeOptions.md).[`onDelete`](/api/rx/interfaces/ICascadeOptions.md#ondelete)

---

### onUpdate? \{#onupdate\}

```ts
onUpdate?:
  | "NO ACTION"
  | "RESTRICT"
  | "CASCADE"
  | "SET NULL"
  | "SET DEFAULT"
  | OnUpdateAction;
```

Defined in: [rx/src/entity/relation-types.interface.ts:205](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/relation-types.interface.ts#L205)

更新时的级联行为
定义更新父表主键时如何处理子表的外键

#### Example

```typescript
// 更新用户ID时级联更新订单的user_id
onUpdate: OnUpdateAction.CASCADE;

// 不允许更新主键（推荐）
onUpdate: OnUpdateAction.RESTRICT;
```

#### Default

```ts
OnUpdateAction.RESTRICT（推荐不更新主键）
```

#### Inherited from

[`ICascadeOptions`](/api/rx/interfaces/ICascadeOptions.md).[`onUpdate`](/api/rx/interfaces/ICascadeOptions.md#onupdate)

---

### properties \{#properties\}

```ts
properties: [string, ...string[]];
```

Defined in: [rx/src/entity/property-types.interface.ts:588](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/property-types.interface.ts#L588)

当前实体的属性或关系 ID 字段。
