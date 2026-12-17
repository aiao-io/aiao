# HeaderProps

Defined in: [rx-admin-react/src/layout/header.tsx:132](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-react/src/layout/header.tsx#L132)

[Header](/api/rx-admin-react/functions/Header.md) 的属性。

## Properties

### alwaysToggleSidebar? \{#alwaystogglesidebar\}

```ts
readonly alwaysToggleSidebar?: boolean;
```

Defined in: [rx-admin-react/src/layout/header.tsx:134](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-react/src/layout/header.tsx#L134)

只要显示侧栏，就在顶栏保留开关。

---

### brandIcon? \{#brandicon\}

```ts
readonly brandIcon?: ReactNode;
```

Defined in: [rx-admin-react/src/layout/header.tsx:144](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-react/src/layout/header.tsx#L144)

品牌图标。

---

### end? \{#end\}

```ts
readonly end?: ReactNode;
```

Defined in: [rx-admin-react/src/layout/header.tsx:148](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-react/src/layout/header.tsx#L148)

顶栏部件区之后的扩展内容。

---

### hiddenWidgets? \{#hiddenwidgets\}

```ts
readonly hiddenWidgets?: readonly WidgetKey[];
```

Defined in: [rx-admin-react/src/layout/header.tsx:138](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-react/src/layout/header.tsx#L138)

已移到其他区域的部件。

---

### menu \{#menu\}

```ts
readonly menu: readonly Node[];
```

Defined in: [rx-admin-react/src/layout/header.tsx:142](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-react/src/layout/header.tsx#L142)

菜单树（顶部导航模式渲染为水平菜单）。

---

### menuToggle? \{#menutoggle\}

```ts
readonly menuToggle?: boolean;
```

Defined in: [rx-admin-react/src/layout/header.tsx:136](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-react/src/layout/header.tsx#L136)

显式控制菜单开关的显示（覆盖 [alwaysToggleSidebar](#alwaystogglesidebar) 的推导）；移动端始终显示。

---

### renderWidget? \{#renderwidget\}

```ts
readonly renderWidget?: (key) => ReactNode;
```

Defined in: [rx-admin-react/src/layout/header.tsx:140](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-react/src/layout/header.tsx#L140)

渲染应用登记的自定义顶栏部件（`AdminShellOptions.widgets`），按偏好里的顺序夹在内置部件之间。

#### Parameters

| Parameter | Type                                                   |
| --------- | ------------------------------------------------------ |
| `key`     | [`WidgetKey`](/api/rx-admin/type-aliases/WidgetKey.md) |

#### Returns

`ReactNode`

---

### start? \{#start\}

```ts
readonly start?: ReactNode;
```

Defined in: [rx-admin-react/src/layout/header.tsx:146](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-react/src/layout/header.tsx#L146)

顶栏部件区之前的扩展内容。
