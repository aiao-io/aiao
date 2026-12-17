# satisfiesCapability()

```ts
function satisfiesCapability(actual, required): boolean;
```

Defined in: [rx-devtools/src/v2/capability.ts:49](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/capability.ts#L49)

判断实际档位是否达到所需档位。

## Parameters

| Parameter  | Type                                                                        | Description                      |
| ---------- | --------------------------------------------------------------------------- | -------------------------------- |
| `actual`   | [`DevToolsCapability`](/api/rx-devtools/type-aliases/DevToolsCapability.md) | connector owner 配置的实际档位。 |
| `required` | [`DevToolsCapability`](/api/rx-devtools/type-aliases/DevToolsCapability.md) | 操作要求的最低档位。             |

## Returns

`boolean`

达到或超过时为 `true`。
