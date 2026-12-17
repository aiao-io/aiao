# PermissionRuleViolation

Defined in: [rx/src/entity/entity-permissions.ts:196](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-permissions.ts#L196)

一条规则形式的违规：哪一行在哪个作用域上缺哪项权限（US-029）

## Remarks

一行一个作用域一条：update 改了作用域属性时前像与写后的作用域分开判，两边都缺就是两条。

## Extends

- [`PermissionViolation`](/api/rx/interfaces/PermissionViolation.md)

## Properties

### entity \{#entity\}

```ts
readonly entity: string;
```

Defined in: [rx/src/entity/entity-permissions.ts:177](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-permissions.ts#L177)

实体名（元数据里的 `name`）

#### Inherited from

[`PermissionViolation`](/api/rx/interfaces/PermissionViolation.md).[`entity`](/api/rx/interfaces/PermissionViolation.md#entity)

---

### id \{#id\}

```ts
readonly id: AiaoRxEntityId;
```

Defined in: [rx/src/entity/entity-permissions.ts:198](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-permissions.ts#L198)

被拒的行

---

### namespace \{#namespace\}

```ts
readonly namespace: string;
```

Defined in: [rx/src/entity/entity-permissions.ts:175](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-permissions.ts#L175)

实体所在命名空间

#### Inherited from

[`PermissionViolation`](/api/rx/interfaces/PermissionViolation.md).[`namespace`](/api/rx/interfaces/PermissionViolation.md#namespace)

---

### operation \{#operation\}

```ts
readonly operation: EntityOperation;
```

Defined in: [rx/src/entity/entity-permissions.ts:179](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-permissions.ts#L179)

被拒绝的写操作

#### Inherited from

[`PermissionViolation`](/api/rx/interfaces/PermissionViolation.md).[`operation`](/api/rx/interfaces/PermissionViolation.md#operation)

---

### reason \{#reason\}

```ts
readonly reason: PermissionRuleViolationReason;
```

Defined in: [rx/src/entity/entity-permissions.ts:204](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-permissions.ts#L204)

被拒的原因

---

### requires \{#requires\}

```ts
readonly requires: string;
```

Defined in: [rx/src/entity/entity-permissions.ts:202](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-permissions.ts#L202)

所需的成员权限

---

### scope \{#scope\}

```ts
readonly scope: string | null;
```

Defined in: [rx/src/entity/entity-permissions.ts:200](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-permissions.ts#L200)

行的作用域键；作用域属性没有值时为 `null`
