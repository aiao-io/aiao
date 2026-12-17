# observeHeaderDensity()

```ts
function observeHeaderDensity(header, onChange): () => void;
```

Defined in: [rx-admin/src/layout/header-density.ts:43](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/header-density.ts#L43)

观察顶栏的宽度，随它的变化回报疏密档。

## Parameters

| Parameter  | Type                  | Description                   |
| ---------- | --------------------- | ----------------------------- |
| `header`   | `HTMLElement`         | 顶栏元素（`.admin-header`）。 |
| `onChange` | (`density`) => `void` | 回报疏密档的回调。            |

## Returns

断开观察的函数。

() => `void`

## Remarks

绑定后会立即回报一次（`ResizeObserver` 在开始观察时总会通知）；疏密档没变时回调照常触发，
去重交给接收方（`ShellUi.setHeaderDensity` 对相同的值不通知）。
