# isDevToolsCommandMessage()

```ts
function isDevToolsCommandMessage(message): message is DevToolsCommandMessage;
```

Defined in: [rx-devtools/src/types.ts:697](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/types.ts#L697)

判断合法消息是否为允许进入页面处理器的命令。

## Parameters

| Parameter | Type                                                                        |
| --------- | --------------------------------------------------------------------------- |
| `message` | [`AnyDevToolsMessage`](/api/rx-devtools/type-aliases/AnyDevToolsMessage.md) |

## Returns

`message is DevToolsCommandMessage`

## Remarks

**这不是权限检查。** `direction` 只是发送方自述的字段，同源脚本可以随便填。
真正的权限边界是 [DevToolsCapability](/api/rx-devtools/type-aliases/DevToolsCapability.md)。
