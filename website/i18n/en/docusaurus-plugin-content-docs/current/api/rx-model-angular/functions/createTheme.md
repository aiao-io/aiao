# createTheme()

```ts
function createTheme(isDark, cssVars): TableTheme;
```

Defined in: packages/rx-model/dist/entity-table/vtable/table-theme.d.ts:78

基于 daisyUI CSS 变量构建 VTable 主题

## Parameters

| Parameter | Type                                                               | Description       |
| --------- | ------------------------------------------------------------------ | ----------------- |
| `isDark`  | `boolean`                                                          | 是否暗色模式      |
| `cssVars` | [`CSSVariables`](/api/rx-model-angular/interfaces/CSSVariables.md) | 主题 CSS 变量集合 |

## Returns

`TableTheme`

VTable 主题对象
