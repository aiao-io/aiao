# moveListViewItem()

```ts
function moveListViewItem<T>(items, index, direction): T[];
```

Defined in: packages/rx-model/dist/entity-list/list-view.d.ts:39

移动字段或排序规则，越过边界时保留原顺序。

## Type Parameters

| Type Parameter                    |
| --------------------------------- |
| <a id="type-parameter-t"></a> `T` |

## Parameters

| Parameter   | Type           |
| ----------- | -------------- |
| `items`     | readonly `T`[] |
| `index`     | `number`       |
| `direction` | `-1` \| `1`    |

## Returns

`T`[]
