# PermissionRuleViolationReason

```ts
type PermissionRuleViolationReason = 'missing-permission' | 'grants-unknown';
```

Defined in: [rx/src/entity/entity-permissions.ts:188](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-permissions.ts#L188)

规则形式违规的原因

- `'missing-permission'`：快照在这一行的作用域上没有所需权限（作用域属性没有值时同样算）
- `'grants-unknown'`：授权快照还没取到，声明了规则的写一律拒绝
