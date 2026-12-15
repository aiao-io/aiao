# deriveRowCapabilities

```ts
const deriveRowCapabilities: (metadata, record, context?) => RowCapabilities;
```

Defined in: packages/rx-model/dist/entity-capabilities.d.ts:99

一行能不能编辑、能不能删除（US-029）

## Parameters

| Parameter  | Type                                                                                     | Description                                                                                             |
| ---------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `metadata` | `Declared`                                                                               | 实体元数据（只读其中的 `permissions` 与 `access`）                                                      |
| `record`   | `Readonly`&lt;`Record`&lt;`string`, `unknown`&gt;&gt;                                    | 这一行的字段值（表格记录或实体实例）；规则形式按其中的作用域属性取作用域                                |
| `context?` | [`EntityCapabilityContext`](/api/rx-model-angular/interfaces/EntityCapabilityContext.md) | 实例侧上下文，见 [EntityCapabilityContext](/api/rx-model-angular/interfaces/EntityCapabilityContext.md) |

## Returns

[`RowCapabilities`](/api/rx-model-angular/interfaces/RowCapabilities.md)

两项能力与不能时的原因；没有规则形式的实体与实体级结论一致、与行无关

## Remarks

看的是这一行此刻的值。写入口按持久化前像判定，两者在保存之后一致；界面只是快速反馈，被拒以写入口为准。
