# QUERY_BUILDER_THEME

```ts
const QUERY_BUILDER_THEME: Context<QueryBuilderTheme | undefined>;
```

Defined in: [rx-model-react/src/query-builder/theme/query-builder-theme.tsx:38](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/theme/query-builder-theme.tsx#L38)

QueryBuilder 主题 context（Angular 侧 `QUERY_BUILDER_THEME` InjectionToken 的 React 等价物）。

## Example

```tsx
<QueryBuilderThemeProvider theme={MY_THEME}>
  <QueryBuilder fields={fields} />
</QueryBuilderThemeProvider>
```
