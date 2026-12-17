# isActiveTimeWindow()

```ts
function isActiveTimeWindow(duration): boolean;
```

Defined in: [utils/src/async/withTimeWindows.ts:16](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/async/withTimeWindows.ts#L16)

时间窗是否需要真正挂入管道。

## Parameters

| Parameter  | Type     | Description |
| ---------- | -------- | ----------- |
| `duration` | `number` | 窗口毫秒数  |

## Returns

`boolean`

仅当 `duration` 是**正有限值**时为 `true`

## Remarks

RAN-011：只有正有限值才代表一个真实的时间窗。`0`（各调用点的默认值）语义是「禁用」，
负值与 `NaN` 是无意义输入，`Infinity` 则会让 `debounceTime` 永不放行 ——
这三类都必须让 operator 整个不进管道，而不是「挂一个 0 毫秒的窗」。
