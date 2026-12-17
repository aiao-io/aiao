# provideQueryBuilderTheme()

```ts
function provideQueryBuilderTheme(theme): void;
```

Defined in: [rx-model-vue/src/query-builder/theme/query-builder-theme.ts:41](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-vue/src/query-builder/theme/query-builder-theme.ts#L41)

提供自定义查询构建器主题（须在组件的 `setup` 阶段调用）。

## Parameters

| Parameter | Type                                                                     | Description |
| --------- | ------------------------------------------------------------------------ | ----------- |
| `theme`   | [`QueryBuilderTheme`](/api/rx-model-vue/interfaces/QueryBuilderTheme.md) | 主题配置    |

## Returns

`void`

## Example

```typescript
// 在应用根组件提供自定义主题
setup() {
  provideQueryBuilderTheme(MY_QUERY_BUILDER_THEME);
}
```
