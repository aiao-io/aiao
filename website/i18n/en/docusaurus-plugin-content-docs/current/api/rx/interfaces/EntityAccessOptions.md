# EntityAccessOptions

Defined in: [rx/src/entity/entity-options.interface.ts:129](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-options.interface.ts#L129)

实体的访问声明（US-029、US-039）

## Remarks

只声明「一行属于哪个作用域」；每个写操作要哪项权限由 [EntityPermissionOptions](/api/rx/interfaces/EntityPermissionOptions.md) 的规则形式声明。
沿原型链就近继承：子类不声明时沿用父类的整份声明，声明了就整体覆盖。
不影响读：读授权按分区（US-033），本地不按作用域隐藏已经同步下来的行。

## Example

```typescript
// 按行的属性取作用域：一行属于 tenant:<tenantId>
@Entity({
  name: 'CatalogItem',
  access: { scope: { property: 'tenantId', prefix: 'tenant:' } },
  permissions: {
    create: { requires: 'edit' },
    update: { requires: 'edit' },
    delete: `{ requires: 'edit' }`
  }
})
class CatalogItem extends EntityBase {}

// 整库一个作用域：库里每一行都属于实例的 AiaoRxOptions.access.scope（如 team:<teamId>）
@Entity({ name: 'Asset', access: { scope: 'database' }, permissions: { update: { requires: 'edit' } } })
class Asset extends EntityBase {}
```

## Properties

### scope \{#scope\}

```ts
readonly scope: EntityAccessScopeOptions | "database";
```

Defined in: [rx/src/entity/entity-options.interface.ts:137](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-options.interface.ts#L137)

行所属的作用域

- [EntityAccessScopeOptions](/api/rx/interfaces/EntityAccessScopeOptions.md)：按行的属性取（US-029），作用域键 = `prefix` + 属性值；
- `'database'`：取库级作用域（US-039）。库里每一行都属于实例的 `AiaoRxOptions.access.scope`，实体上不必有承载作用域的列；
  判定不读前像（作用域不随行变化）。实例没给作用域键时 `AiaoRx.init()` 报元数据校验错误。
