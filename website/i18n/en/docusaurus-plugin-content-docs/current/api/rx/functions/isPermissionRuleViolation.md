# isPermissionRuleViolation()

```ts
function isPermissionRuleViolation(violation): violation is PermissionRuleViolation;
```

Defined in: [rx/src/entity/entity-permissions.ts:212](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-permissions.ts#L212)

违规是不是规则形式的

## Parameters

| Parameter   | Type                                                               | Description                                                                                      |
| ----------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| `violation` | [`PermissionViolation`](/api/rx/interfaces/PermissionViolation.md) | [PermissionDeniedError.violations](/api/rx/classes/PermissionDeniedError.md#violations) 里的一项 |

## Returns

`violation is PermissionRuleViolation`
