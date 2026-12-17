# calculateDropMode()

```ts
function calculateDropMode(clientY, rect, isGroup): QueryDropMode;
```

Defined in: [rx-model-vue/src/query-builder/query-group/query-drag-drop.ts:91](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-vue/src/query-builder/query-group/query-drag-drop.ts#L91)

按 clientY 在目标矩形中的位置计算放置模式（组模式含 into 区间）

## Parameters

| Parameter | Type      |
| --------- | --------- |
| `clientY` | `number`  |
| `rect`    | `DOMRect` |
| `isGroup` | `boolean` |

## Returns

[`QueryDropMode`](/api/rx-model-vue/type-aliases/QueryDropMode.md)
