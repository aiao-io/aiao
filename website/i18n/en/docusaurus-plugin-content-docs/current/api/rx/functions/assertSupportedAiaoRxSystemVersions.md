# assertSupportedAiaoRxSystemVersions()

```ts
function assertSupportedAiaoRxSystemVersions(state): void;
```

Defined in: [rx/src/system/migration.ts:317](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/migration.ts#L317)

断言库的版本不高于本进程支持的版本，否则拒绝打开。

## Parameters

| Parameter | Type                                                                         | Description                                                                            |
| --------- | ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `state`   | [`AiaoRxSystemVersionState`](/api/rx/interfaces/AiaoRxSystemVersionState.md) | [getAiaoRxSystemVersionState](/api/rx/functions/getAiaoRxSystemVersionState.md) 的结果 |

## Returns

`void`

## Throws

[UnsupportedAiaoRxSystemVersionError](/api/rx/classes/UnsupportedAiaoRxSystemVersionError.md) 任一号高于本进程常量时

## Remarks

只拦「库比客户端新」。落后（含全新库的 `0`）在这里一律放行——那是
[isCurrentAiaoRxSystemVersion](/api/rx/functions/isCurrentAiaoRxSystemVersion.md) 接手、由适配器补迁移的正常路径，
在这里拦住会让所有需要升级的库都打不开。
