# isDevToolsMessage()

```ts
function isDevToolsMessage(data): data is AnyDevToolsMessage;
```

Defined in: [rx-devtools/src/types.ts:644](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/types.ts#L644)

严格校验消息 envelope、方向、已知类型和命令 payload。

## Parameters

| Parameter | Type      |
| --------- | --------- |
| `data`    | `unknown` |

## Returns

`data is AnyDevToolsMessage`
