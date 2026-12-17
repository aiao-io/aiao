# HeaderDensity

```ts
type HeaderDensity = 'full' | 'compact' | 'minimal';
```

Defined in: [rx-admin/src/layout/header-density.ts:13](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/header-density.ts#L13)

顶栏的疏密档：按顶栏自身的宽度（而不是视口宽度）决定部件收多紧。

## Remarks

侧栏与停靠在右侧的偏好面板都会挤占顶栏，视口宽度因此不能代表顶栏的可用宽度。

- `full`：完整，部件带文字标签；
- `compact`：紧凑，部件只留图标（名称仍是可访问名称与悬停提示）；
- `minimal`：极简，面包屑与次要的内置部件（主题、语言、时区、全屏、刷新、锁屏）也收起，
  它们仍可经偏好面板与命令面板使用。

样式读取顶栏上的 `data-density` 属性，自定义部件读取 `AdminShell.compactHeader`。
