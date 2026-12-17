# scheduleEditorSetup()

```ts
function scheduleEditorSetup(fn): void;
```

Defined in: packages/rx-model/dist/entity-table/editors/global-overlay-editor.d.ts:21

延迟执行编辑器初始化（注册外部点击监听 + 聚焦），避免 VTable 事件干扰

## Parameters

| Parameter | Type         | Description          |
| --------- | ------------ | -------------------- |
| `fn`      | () => `void` | 延迟执行的初始化回调 |

## Returns

`void`
