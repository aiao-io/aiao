# AdminLayoutProps

Defined in: [rx-admin-react/src/layout/admin-layout.tsx:16](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-react/src/layout/admin-layout.tsx#L16)

[AdminLayout](/api/rx-admin-react/functions/AdminLayout.md) 的属性。

## Properties

### brandIcon? \{#brandicon\}

```ts
readonly brandIcon?: ReactNode;
```

Defined in: [rx-admin-react/src/layout/admin-layout.tsx:34](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-react/src/layout/admin-layout.tsx#L34)

品牌图标（没有 Logo 图片时显示）。

---

### children \{#children\}

```ts
readonly children: ReactNode;
```

Defined in: [rx-admin-react/src/layout/admin-layout.tsx:28](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-react/src/layout/admin-layout.tsx#L28)

路由出口。

---

### headerEnd? \{#headerend\}

```ts
readonly headerEnd?: ReactNode;
```

Defined in: [rx-admin-react/src/layout/admin-layout.tsx:44](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-react/src/layout/admin-layout.tsx#L44)

顶栏部件区之后的扩展内容。

---

### headerStart? \{#headerstart\}

```ts
readonly headerStart?: ReactNode;
```

Defined in: [rx-admin-react/src/layout/admin-layout.tsx:42](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-react/src/layout/admin-layout.tsx#L42)

顶栏部件区之前的扩展内容。

---

### hiddenHeaderWidgets? \{#hiddenheaderwidgets\}

```ts
readonly hiddenHeaderWidgets?: readonly WidgetKey[];
```

Defined in: [rx-admin-react/src/layout/admin-layout.tsx:38](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-react/src/layout/admin-layout.tsx#L38)

已移到其他区域的顶栏部件。

---

### menu \{#menu\}

```ts
readonly menu: readonly MenuNode<ReactNode>[];
```

Defined in: [rx-admin-react/src/layout/admin-layout.tsx:18](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-react/src/layout/admin-layout.tsx#L18)

导航菜单。

---

### menuToggle? \{#menutoggle\}

```ts
readonly menuToggle?: boolean;
```

Defined in: [rx-admin-react/src/layout/admin-layout.tsx:32](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-react/src/layout/admin-layout.tsx#L32)

显式控制顶栏菜单开关的显示，缺省按「提供了 sidebarEnd」推导；移动端始终显示。

---

### navigating? \{#navigating\}

```ts
readonly navigating?: boolean;
```

Defined in: [rx-admin-react/src/layout/admin-layout.tsx:30](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-react/src/layout/admin-layout.tsx#L30)

导航进行中（懒加载路由、loader），驱动顶部进度条与加载遮罩。

---

### navigationMenu? \{#navigationmenu\}

```ts
readonly navigationMenu?: readonly MenuNode<ReactNode>[];
```

Defined in: [rx-admin-react/src/layout/admin-layout.tsx:20](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-react/src/layout/admin-layout.tsx#L20)

可见导航树，缺省使用完整菜单。完整菜单仍用于页签标题与命令面板。

---

### renderHeaderWidget? \{#renderheaderwidget\}

```ts
readonly renderHeaderWidget?: (key) => ReactNode;
```

Defined in: [rx-admin-react/src/layout/admin-layout.tsx:40](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-react/src/layout/admin-layout.tsx#L40)

渲染应用登记的自定义顶栏部件（`AdminShellOptions.widgets`）：按键返回内容，位置与显隐由偏好里的顺序决定。

#### Parameters

| Parameter | Type                                                   |
| --------- | ------------------------------------------------------ |
| `key`     | [`WidgetKey`](/api/rx-admin/type-aliases/WidgetKey.md) |

#### Returns

`ReactNode`

---

### renderMenuExtra? \{#rendermenuextra\}

```ts
readonly renderMenuExtra?: RenderMenuExtra;
```

Defined in: [rx-admin-react/src/layout/admin-layout.tsx:36](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-react/src/layout/admin-layout.tsx#L36)

菜单项右侧附加内容，如数量徽标。

---

### sidebarEnd? \{#sidebarend\}

```ts
readonly sidebarEnd?: ReactNode;
```

Defined in: [rx-admin-react/src/layout/admin-layout.tsx:24](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-react/src/layout/admin-layout.tsx#L24)

侧栏底部的内容。传入后，折叠开关移到顶栏。

---

### sidebarStart? \{#sidebarstart\}

```ts
readonly sidebarStart?: ReactNode;
```

Defined in: [rx-admin-react/src/layout/admin-layout.tsx:22](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-react/src/layout/admin-layout.tsx#L22)

侧栏菜单上方的内容，替代品牌。

---

### statusBarEnd? \{#statusbarend\}

```ts
readonly statusBarEnd?: ReactNode;
```

Defined in: [rx-admin-react/src/layout/admin-layout.tsx:48](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-react/src/layout/admin-layout.tsx#L48)

底部状态栏右侧的扩展内容；窄屏放不下时先于左侧收起。

---

### statusBarStart? \{#statusbarstart\}

```ts
readonly statusBarStart?: ReactNode;
```

Defined in: [rx-admin-react/src/layout/admin-layout.tsx:46](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-react/src/layout/admin-layout.tsx#L46)

底部状态栏左侧的扩展内容；两侧都没有内容时不渲染状态栏。

---

### url \{#url\}

```ts
readonly url: string;
```

Defined in: [rx-admin-react/src/layout/admin-layout.tsx:26](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-react/src/layout/admin-layout.tsx#L26)

当前路由地址（路径 + 查询串），路由变化时外壳据此同步页签、标题与面包屑。
