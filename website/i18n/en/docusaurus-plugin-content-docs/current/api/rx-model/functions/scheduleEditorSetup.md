# scheduleEditorSetup()

```ts
function scheduleEditorSetup(fn): void;
```

Defined in: [rx-model/src/entity-table/editors/global-overlay-editor.ts:26](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/editors/global-overlay-editor.ts#L26)

延迟执行编辑器初始化（注册外部点击监听 + 聚焦），避免 VTable 事件干扰

## Parameters

| Parameter | Type         | Description          |
| --------- | ------------ | -------------------- |
| `fn`      | () => `void` | 延迟执行的初始化回调 |

## Returns

`void`
