# applyPopoverPosition()

```ts
function applyPopoverPosition(el, triggerRect, gap?, minSpaceBelow?): void;
```

Defined in: packages/rx-model/dist/query-builder/utils/popover-position.d.ts:23

将 calcPopoverPosition 的结果直接应用到弹出层 DOM 元素。

## Parameters

| Parameter        | Type          | Description                                     |
| ---------------- | ------------- | ----------------------------------------------- |
| `el`             | `HTMLElement` | 弹出层 DOM 元素                                 |
| `triggerRect`    | `DOMRect`     | 触发按钮的 DOMRect                              |
| `gap?`           | `number`      | 触发元素与弹出层之间的间距（单位 px，默认 2）   |
| `minSpaceBelow?` | `number`      | 判断下方空间是否充足的阈值（单位 px，默认 120） |

## Returns

`void`
