# isControlPlaneErrorCode()

```ts
function isControlPlaneErrorCode(
  value
): value is
  | 'protocol_unsupported'
  | 'invalid_message'
  | 'invalid_identifier'
  | 'session_invalid'
  | 'session_closed'
  | 'session_budget_exhausted'
  | 'request_limit_exceeded'
  | 'transfer_limit_exceeded'
  | 'request_timeout'
  | 'transfer_timeout'
  | 'request_duplicate'
  | 'transfer_duplicate';
```

Defined in: [rx-devtools/src/v2/errors.ts:107](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/errors.ts#L107)

判断值是否为控制面错误码。

## Parameters

| Parameter | Type      | Description |
| --------- | --------- | ----------- |
| `value`   | `unknown` | 待检查值。  |

## Returns

value is "protocol\_unsupported" \| "invalid\_message" \| "invalid\_identifier" \| "session\_invalid" \| "session\_closed" \| "session\_budget\_exhausted" \| "request\_limit\_exceeded" \| "transfer\_limit\_exceeded" \| "request\_timeout" \| "transfer\_timeout" \| "request\_duplicate" \| "transfer\_duplicate"

属于控制面联合时为 `true`。
