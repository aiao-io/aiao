# applyPopoverPosition()

```ts
function applyPopoverPosition(el, triggerRect, gap?, minSpaceBelow?): void;
```

Defined in: [rx-model/src/query-builder/utils/popover-position.ts:29](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/utils/popover-position.ts#L29)

将 calcPopoverPosition 的结果直接应用到弹出层 DOM 元素。

## Parameters

| Parameter        | Type          | Default value | Description                                     |
| ---------------- | ------------- | ------------- | ----------------------------------------------- |
| `el`             | `HTMLElement` | `undefined`   | 弹出层 DOM 元素                                 |
| `triggerRect`    | `DOMRect`     | `undefined`   | 触发按钮的 DOMRect                              |
| `gap?`           | `number`      | `2`           | 触发元素与弹出层之间的间距（单位 px，默认 2）   |
| `minSpaceBelow?` | `number`      | `120`         | 判断下方空间是否充足的阈值（单位 px，默认 120） |

## Returns

`void`
