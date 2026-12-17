# snapshotRecordBytes()

```ts
function snapshotRecordBytes(record): number;
```

Defined in: [rx-devtools/src/provider/snapshot.ts:167](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/provider/snapshot.ts#L167)

一条规范记录的字节数。

## Parameters

| Parameter | Type                                                                                | Description    |
| --------- | ----------------------------------------------------------------------------------- | -------------- |
| `record`  | [`DevToolsSnapshotRecord`](/api/rx-devtools/type-aliases/DevToolsSnapshotRecord.md) | 规范记录元组。 |

## Returns

`number`

该记录的规范 JSON 字节数。

## Remarks

固定为 `TextEncoder().encode(JSON.stringify(tuple)).byteLength`，**不含** transport
envelope。用字节而不是 `String.length`：后者数的是 UTF-16 码元，含非 ASCII 路径的
同一份数据在两端会算出不同的值。
