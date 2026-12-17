# dueStatus()

```ts
function dueStatus(dueDate, today): DueStatus | null;
```

Defined in: [rx-plugin-board/src/due-status.ts:14](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/due-status.ts#L14)

截止日相对本地今天的状态；没有截止日返回 `null`。

## Parameters

| Parameter | Type               |
| --------- | ------------------ |
| `dueDate` | `string` \| `null` |
| `today`   | `string`           |

## Returns

[`DueStatus`](/api/rx-plugin-board/type-aliases/DueStatus.md) \| `null`
