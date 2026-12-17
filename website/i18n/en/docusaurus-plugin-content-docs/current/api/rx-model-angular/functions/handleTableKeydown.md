# handleTableKeydown()

```ts
function handleTableKeydown(ctx, e): void;
```

Defined in: packages/rx-model/dist/entity-table/vtable/table-keyboard.d.ts:36

表格容器 keydown 事件处理 — 剪贴板快捷键 + 布尔切换 + 删除。
编辑状态下不拦截剪贴板快捷键与删除键。

## Parameters

| Parameter | Type                                                                                   | Description    |
| --------- | -------------------------------------------------------------------------------------- | -------------- |
| `ctx`     | [`KeyboardHandlerContext`](/api/rx-model-angular/interfaces/KeyboardHandlerContext.md) | 键盘处理上下文 |
| `e`       | `KeyboardEvent`                                                                        | 键盘事件       |

## Returns

`void`
