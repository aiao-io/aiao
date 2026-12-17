# calculateDropMode()

```ts
function calculateDropMode(clientY, rect, isGroup): QueryDropMode;
```

Defined in: [rx-model-react/src/query-builder/query-group/query-group.tsx:124](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/query-group/query-group.tsx#L124)

按 clientY 与目标矩形计算放置模式（组模式支持 into）。

## Parameters

| Parameter | Type      |
| --------- | --------- |
| `clientY` | `number`  |
| `rect`    | `DOMRect` |
| `isGroup` | `boolean` |

## Returns

[`QueryDropMode`](/api/rx-model-react/type-aliases/QueryDropMode.md)
