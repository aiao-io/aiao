# AiaoRxChangeEntityMetadataResolver

```ts
type AiaoRxChangeEntityMetadataResolver = (entity, namespace) => EntityMetadata | undefined;
```

Defined in: [rx/src/system/change-codec.ts:216](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/change-codec.ts#L216)

反查**对端实体**元数据的回调。

## Parameters

| Parameter   | Type     | Description          |
| ----------- | -------- | -------------------- |
| `entity`    | `string` | 对端实体名           |
| `namespace` | `string` | 对端实体所在命名空间 |

## Returns

[`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md) \| `undefined`

找到则返回元数据，未在本进程注册时返回 `undefined`

## Remarks

只在一种情况下被用到：patch 里的 key 是外键列，而本实体的 `propertyMap` 里
没有它（多对多中间表只声明本侧外键是典型场景）。这时列的真实类型写在**对端**
的 `id` 上，不反查就会把一个 `bigint` 外键当普通值直接落 JSON。

具名导出是为了让 `@aiao/rx-plugin-working-tree` 的工作树 patch codec 与各适配器的
`encryptionContext.resolveEntityMetadata` 引用**同一个**类型，而不是各自声明一份
结构相同的匿名签名——结构相同的类型改起来不会互相报错，改漂了也没人知道。
