# HeaderWidgetsProps

Defined in: [rx-admin-react/src/widgets/header-widgets.tsx:190](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-react/src/widgets/header-widgets.tsx#L190)

[HeaderWidgets](/api/rx-admin-react/functions/HeaderWidgets.md) 的属性。

## Properties

### hidden? \{#hidden\}

```ts
readonly hidden?: readonly WidgetKey[];
```

Defined in: [rx-admin-react/src/widgets/header-widgets.tsx:192](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-react/src/widgets/header-widgets.tsx#L192)

已移到其他区域的部件。

---

### renderWidget? \{#renderwidget\}

```ts
readonly renderWidget?: (key) => ReactNode;
```

Defined in: [rx-admin-react/src/widgets/header-widgets.tsx:194](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-react/src/widgets/header-widgets.tsx#L194)

渲染应用登记的自定义部件（`AdminShellOptions.widgets`）；没有渲染入口或返回空时该部件不显示内容。

#### Parameters

| Parameter | Type                                                   |
| --------- | ------------------------------------------------------ |
| `key`     | [`WidgetKey`](/api/rx-admin/type-aliases/WidgetKey.md) |

#### Returns

`ReactNode`
