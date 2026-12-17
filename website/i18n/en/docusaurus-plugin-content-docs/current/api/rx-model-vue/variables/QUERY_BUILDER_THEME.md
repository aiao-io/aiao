# QUERY_BUILDER_THEME

```ts
const QUERY_BUILDER_THEME: InjectionKey<QueryBuilderTheme>;
```

Defined in: [rx-model-vue/src/query-builder/theme/query-builder-theme.ts:26](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-vue/src/query-builder/theme/query-builder-theme.ts#L26)

QueryBuilder 主题注入键（对齐 Angular 侧的 `QUERY_BUILDER_THEME` DI 令牌）。

应用层通过 [provideQueryBuilderTheme](/api/rx-model-vue/functions/provideQueryBuilderTheme.md) 提供自定义主题；未提供时
组件回退到 [DEFAULT\_QUERY\_BUILDER\_THEME](/api/rx-model-vue/variables/DEFAULT_QUERY_BUILDER_THEME.md)。
