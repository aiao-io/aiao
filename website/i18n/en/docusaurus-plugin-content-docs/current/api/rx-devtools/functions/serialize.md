# serialize()

```ts
function serialize(event, sequence): SerializedEvent;
```

Defined in: [rx-devtools/src/serializer.ts:222](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/serializer.ts#L222)

序列化 AiaoRx 事件

## Parameters

| Parameter  | Type                                           |
| ---------- | ---------------------------------------------- |
| `event`    | `object` & `Record`&lt;`string`, `unknown`&gt; |
| `sequence` | `number`                                       |

## Returns

[`SerializedEvent`](/api/rx-devtools/interfaces/SerializedEvent.md)
