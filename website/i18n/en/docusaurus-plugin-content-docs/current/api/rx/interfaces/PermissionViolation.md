# PermissionViolation

Defined in: [rx/src/entity/entity-permissions.ts:173](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-permissions.ts#L173)

一条权限违规：哪个实体的哪个写操作被公开写入口拒绝

## Remarks

`'system'` 的违规恰是这三个字段（US-027）。规则形式的违规（US-029）是它的扩展
[PermissionRuleViolation](/api/rx/interfaces/PermissionRuleViolation.md)，多带行 id、作用域、所需权限与原因，用 [isPermissionRuleViolation](/api/rx/functions/isPermissionRuleViolation.md) 区分。

## Extended by

- [`PermissionRuleViolation`](/api/rx/interfaces/PermissionRuleViolation.md)

## Properties

### entity \{#entity\}

```ts
readonly entity: string;
```

Defined in: [rx/src/entity/entity-permissions.ts:177](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-permissions.ts#L177)

实体名（元数据里的 `name`）

---

### namespace \{#namespace\}

```ts
readonly namespace: string;
```

Defined in: [rx/src/entity/entity-permissions.ts:175](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-permissions.ts#L175)

实体所在命名空间

---

### operation \{#operation\}

```ts
readonly operation: EntityOperation;
```

Defined in: [rx/src/entity/entity-permissions.ts:179](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-permissions.ts#L179)

被拒绝的写操作
