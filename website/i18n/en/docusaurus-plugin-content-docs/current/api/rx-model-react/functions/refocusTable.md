# refocusTable()

```ts
function refocusTable(container): void;
```

Defined in: packages/rx-model/dist/entity-table/editors/global-overlay-editor.d.ts:27

编辑结束后将焦点还给 VTable root element（tabindex=0 的 .vtable div = ctx.container = table.getElement()），使方向键导航继续工作

## Parameters

| Parameter   | Type                                   | Description     |
| ----------- | -------------------------------------- | --------------- |
| `container` | `HTMLElement` \| `null` \| `undefined` | VTable 容器元素 |

## Returns

`void`
