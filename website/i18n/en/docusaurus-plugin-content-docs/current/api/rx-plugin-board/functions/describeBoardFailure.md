# describeBoardFailure()

```ts
function describeBoardFailure(error): string;
```

Defined in: [rx-plugin-board/src/write-notifier.ts:35](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/write-notifier.ts#L35)

把任意错误归纳成可展示的原因：稳定错误码优先（`reason` / `code`），不解析 message 文本。

## Parameters

| Parameter | Type      |
| --------- | --------- |
| `error`   | `unknown` |

## Returns

`string`
