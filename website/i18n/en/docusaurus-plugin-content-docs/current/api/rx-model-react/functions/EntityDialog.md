# EntityDialog()

```ts
function EntityDialog(__namedParameters): Element;
```

Defined in: [rx-model-react/src/entity-dialog/entity-dialog.tsx:42](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/entity-dialog/entity-dialog.tsx#L42)

对话框外壳组件：标题栏（拖拽 / 全屏 / 关闭）+ 八向缩放 + 内容投影。

## Parameters

| Parameter           | Type                                                                       |
| ------------------- | -------------------------------------------------------------------------- |
| `__namedParameters` | [`EntityDialogProps`](/api/rx-model-react/interfaces/EntityDialogProps.md) |

## Returns

`Element`

## Remarks

在 Dialog 内使用时从 DialogContext 拿到面板引用；
独立使用（无对话框语境）时仅渲染 `children`，与 Angular 的
「非 DIALOG 语境只渲染投影内容」一致。
