# EntityAccessScope

```ts
type EntityAccessScope = EntityPropertyAccessScope | EntityDatabaseAccessScope;
```

Defined in: [rx/src/entity/entity-permissions.ts:89](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-permissions.ts#L89)

读出来的作用域声明：按 `kind` 区分按属性（`prefix` 已补齐）与库级两种
