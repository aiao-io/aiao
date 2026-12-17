# HttpChangeFeedOpenHook

```ts
type HttpChangeFeedOpenHook = (report) => void;
```

Defined in: [rx-adapter-http/src/http.interface.ts:391](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/http.interface.ts#L391)

**`Experimental`**

诊断回调：变更通知通道接通时被调用。

## Parameters

| Parameter | Type                                                                                      |
| --------- | ----------------------------------------------------------------------------------------- |
| `report`  | [`HttpChangeFeedOpenReport`](/api/rx-adapter-http/interfaces/HttpChangeFeedOpenReport.md) |

## Returns

`void`

## Remarks

**同步调用、返回值忽略、抛错被丢弃**，与 [HttpChangeFeedUnavailableHook](/api/rx-adapter-http/type-aliases/HttpChangeFeedUnavailableHook.md) 同一条口径：
诊断口失败绝不能带塌通道。它在这次接通的记账（退避判据的起点、D7 全量失效）之后才被调用，
抛错时那些都已经做完。

随 [HttpAdapterOptions.changeFeed](/api/rx-adapter-http/interfaces/HttpAdapterOptions.md#changefeed) 一起不在 1.0 兼容承诺内。
