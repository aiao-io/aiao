# GetEntityMetadataFn

```ts
type GetEntityMetadataFn = (entity) => DevToolsEntityMetadata | undefined;
```

Defined in: [rx-devtools/src/connector-types.ts:95](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/connector-types.ts#L95)

实体元数据读取函数。

## Parameters

| Parameter | Type                                               |
| --------- | -------------------------------------------------- |
| `entity`  | [`EntityType`](/api/rx/type-aliases/EntityType.md) |

## Returns

\| [`DevToolsEntityMetadata`](/api/rx-devtools/interfaces/DevToolsEntityMetadata.md)
\| `undefined`

## Remarks

上游 `getEntityMetadata`（fail-fast，未装饰即抛）与 `tryGetEntityMetadata`
（返回 `undefined`）都满足本签名，由调用方决定要哪种语义。
