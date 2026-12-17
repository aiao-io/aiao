# handleTableKeydown()

```ts
function handleTableKeydown(ctx, e): void;
```

Defined in: [rx-model/src/entity-table/vtable/table-keyboard.ts:50](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/vtable/table-keyboard.ts#L50)

表格容器 keydown 事件处理 — 剪贴板快捷键 + 布尔切换 + 删除。
编辑状态下不拦截剪贴板快捷键与删除键。

## Parameters

| Parameter | Type                                                                           | Description    |
| --------- | ------------------------------------------------------------------------------ | -------------- |
| `ctx`     | [`KeyboardHandlerContext`](/api/rx-model/interfaces/KeyboardHandlerContext.md) | 键盘处理上下文 |
| `e`       | `KeyboardEvent`                                                                | 键盘事件       |

## Returns

`void`
