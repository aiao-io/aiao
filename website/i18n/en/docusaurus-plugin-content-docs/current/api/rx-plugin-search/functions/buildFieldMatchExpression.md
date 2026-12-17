# buildFieldMatchExpression()

```ts
function buildFieldMatchExpression(field, compiled): string;
```

Defined in: [rx-plugin-search/src/core/search-engine.ts:81](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/core/search-engine.ts#L81)

FTS5 列过滤表达式：`<field> : (<compiled.match>)`

## Parameters

| Parameter  | Type            |
| ---------- | --------------- |
| `field`    | `string`        |
| `compiled` | `CompiledQuery` |

## Returns

`string`
