# isDevToolsCapability()

```ts
function isDevToolsCapability(value): value is DevToolsCapability;
```

Defined in: [rx-devtools/src/v2/capability.ts:38](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/capability.ts#L38)

判断值是否为合法的 capability 档位。

## Parameters

| Parameter | Type      | Description |
| --------- | --------- | ----------- |
| `value`   | `unknown` | 待检查值。  |

## Returns

`value is DevToolsCapability`

是三个已知档位之一时为 `true`。
