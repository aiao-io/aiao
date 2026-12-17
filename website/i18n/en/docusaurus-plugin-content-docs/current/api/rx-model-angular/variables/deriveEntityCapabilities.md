# deriveEntityCapabilities

```ts
const deriveEntityCapabilities: (metadata, context?) => EntityCapabilities;
```

Defined in: packages/rx-model/dist/entity-capabilities.d.ts:87

由实体元数据派生界面能力

## Parameters

| Parameter  | Type                                                                                     | Description                                                                                             |
| ---------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `metadata` | `Declared`                                                                               | 实体元数据（只读其中的 `permissions` 与 `access`）                                                      |
| `context?` | [`EntityCapabilityContext`](/api/rx-model-angular/interfaces/EntityCapabilityContext.md) | 实例侧上下文，见 [EntityCapabilityContext](/api/rx-model-angular/interfaces/EntityCapabilityContext.md) |

## Returns

[`EntityCapabilities`](/api/rx-model-angular/interfaces/EntityCapabilities.md)

三项能力；未声明的操作按 `'both'` 计，即可用

## Example

```typescript
const { canCreate, canEdit, canDelete } = deriveEntityCapabilities(getEntityMetadata(Invoice), {
  readOnly: rx.readOnly,
  grants: rx.grants.snapshot
});
```
