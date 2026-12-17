# deriveCreateCapability()

```ts
function deriveCreateCapability(metadata, draft, context?): CreateCapability;
```

Defined in: [rx-model/src/entity-capabilities.ts:209](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-capabilities.ts#L209)

一条待建的行能不能新建（US-029）

## Parameters

| Parameter  | Type                                                                             | Description                                                                                     |
| ---------- | -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `metadata` | `Declared`                                                                       | 实体元数据（只读其中的 `permissions` 与 `access`）                                              |
| `draft`    | `Readonly`&lt;`Record`&lt;`string`, `unknown`&gt;&gt;                            | 待建行的字段值；规则形式按其中的作用域属性取作用域                                              |
| `context?` | [`EntityCapabilityContext`](/api/rx-model/interfaces/EntityCapabilityContext.md) | 实例侧上下文，见 [EntityCapabilityContext](/api/rx-model/interfaces/EntityCapabilityContext.md) |

## Returns

[`CreateCapability`](/api/rx-model/interfaces/CreateCapability.md)

能不能建，不能时的原因；没有规则形式的实体与实体级的 `canCreate` 一致、与草稿无关

## Remarks

给新建表单选作用域用：只列出能建的作用域（例如有 `edit` 的租户）。写入口判 create 看的也是新行的作用域，
保存时以写入口为准。

## Example

```typescript
const context = { readOnly: rx.readOnly, grants: rx.grants.snapshot };
const tenants = allTenants.filter(t => deriveCreateCapability(metadata, { tenantId: t.id }, context).canCreate);
```
