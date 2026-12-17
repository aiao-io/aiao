# getTableContainer()

```ts
function getTableContainer(table): HTMLElement | undefined;
```

Defined in: [rx-model/src/entity-table/vtable/vtable-compat.ts:40](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/vtable/vtable-compat.ts#L40)

获取表格 DOM 容器元素

## Parameters

| Parameter | Type           | Description  |
| --------- | -------------- | ------------ |
| `table`   | `ListTableAll` | 目标表格实例 |

## Returns

`HTMLElement` \| `undefined`

容器元素；VTable 未提供该方法时返回 undefined
