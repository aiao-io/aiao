# deriveWriteBlockedReason

```ts
const deriveWriteBlockedReason: (metadata, context?) => EntityWriteBlockedReason | undefined;
```

Defined in: packages/rx-model/dist/entity-capabilities.d.ts:126

整个实体的写入口为什么都关着（US-029 AC#20）：界面据此给出可读的原因

## Parameters

| Parameter  | Type                                                                                      | Description                                                                                             |
| ---------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `metadata` | `Pick`&lt;[`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md), `"permissions"`&gt; | 实体元数据（只读其中的 `permissions`）                                                                  |
| `context?` | [`EntityCapabilityContext`](/api/rx-model-angular/interfaces/EntityCapabilityContext.md)  | 实例侧上下文，见 [EntityCapabilityContext](/api/rx-model-angular/interfaces/EntityCapabilityContext.md) |

## Returns

\| [`EntityWriteBlockedReason`](/api/rx-model-angular/type-aliases/EntityWriteBlockedReason.md)
\| `undefined`

只读实例为 `'read-only-instance'`；有规则形式的操作而快照没传或未取到为 `'grants-unknown'`；否则 `undefined`
