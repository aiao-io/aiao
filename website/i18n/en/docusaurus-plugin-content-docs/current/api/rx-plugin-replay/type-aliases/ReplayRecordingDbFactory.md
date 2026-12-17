# ReplayRecordingDbFactory

```ts
type ReplayRecordingDbFactory = (entities) => AiaoRx | Promise<AiaoRx>;
```

Defined in: [rx-plugin-replay/src/options.ts:29](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay/src/options.ts#L29)

录制库工厂：收到本插件的实体清单，返回一个**独立**的 `AiaoRx`（不要是被录的应用库）。

## Parameters

| Parameter  | Type                                                          |
| ---------- | ------------------------------------------------------------- |
| `entities` | readonly [`EntityType`](/api/rx/type-aliases/EntityType.md)[] |

## Returns

\| [`AiaoRx`](/api/rx/classes/AiaoRx.md)
\| `Promise`&lt;[`AiaoRx`](/api/rx/classes/AiaoRx.md)&gt;

## Remarks

每个连接纪元只在第一次需要存储时调用一次。返回的库若尚未 `init()`，插件替它 `init()` 后再 `connect()`。
