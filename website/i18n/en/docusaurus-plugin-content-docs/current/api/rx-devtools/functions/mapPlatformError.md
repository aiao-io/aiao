# mapPlatformError()

```ts
function mapPlatformError(origin, error): DevToolsErrorPayload;
```

Defined in: [rx-devtools/src/v2/error-mapping.ts:159](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/error-mapping.ts#L159)

把一个平台异常映射成 provider 错误载荷。

## Parameters

| Parameter | Type                                                                          | Description                  |
| --------- | ----------------------------------------------------------------------------- | ---------------------------- |
| `origin`  | [`DevToolsErrorOrigin`](/api/rx-devtools/type-aliases/DevToolsErrorOrigin.md) | 调用方所处的平台，不做嗅探。 |
| `error`   | `unknown`                                                                     | 平台抛出或回传的任意值。     |

## Returns

[`DevToolsErrorPayload`](/api/rx-devtools/interfaces/DevToolsErrorPayload.md)

穷尽联合里的一个码，外加由 [DEVTOOLS\_PROVIDER\_ERROR\_RETRYABLE](/api/rx-devtools/variables/DEVTOOLS_PROVIDER_ERROR_RETRYABLE.md) 决定的可重试性。

## Remarks

结果**不含** `message`；平台的消息、栈与原始错误码一律不出门。
