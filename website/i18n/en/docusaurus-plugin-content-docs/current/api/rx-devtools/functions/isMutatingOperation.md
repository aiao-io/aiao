# isMutatingOperation()

```ts
function isMutatingOperation(domain, operation): boolean;
```

Defined in: [rx-devtools/src/v2/authorization.ts:158](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/authorization.ts#L158)

判断一个操作是否会改变持久状态。

## Parameters

| Parameter   | Type                                      | Description     |
| ----------- | ----------------------------------------- | --------------- |
| `domain`    | `"database"` \| `"files"` \| `"settings"` | provider 领域。 |
| `operation` | `string`                                  | 操作名。        |

## Returns

`boolean`

该操作要求 `full` 档时为 `true`；未登记的操作为 `false`。
