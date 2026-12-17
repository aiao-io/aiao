# toCapturedWrite()

```ts
function toCapturedWrite(change, unitId, origin): CapturedWrite;
```

Defined in: [rx-plugin-working-tree/src/working-tree/capture-runtime.ts:138](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/capture-runtime.ts#L138)

把一条变更日志折成一次待捕获的写

## Parameters

| Parameter | Type                                                                                   | Description                             |
| --------- | -------------------------------------------------------------------------------------- | --------------------------------------- |
| `change`  | [`ChangeCaptureSource`](/api/rx-plugin-working-tree/interfaces/ChangeCaptureSource.md) | 变更日志列集                            |
| `unitId`  | `string`                                                                               | 本次原子边界的单元 id；整事务共用同一个 |
| `origin`  | [`WriteEntryOrigin`](/api/rx-plugin-working-tree/type-aliases/WriteEntryOrigin.md)     | 该写的来源                              |

## Returns

[`CapturedWrite`](/api/rx-plugin-working-tree/interfaces/CapturedWrite.md)

[CapturedWrite](/api/rx-plugin-working-tree/interfaces/CapturedWrite.md)
