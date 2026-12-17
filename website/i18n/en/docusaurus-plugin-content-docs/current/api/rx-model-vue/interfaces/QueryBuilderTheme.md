# QueryBuilderTheme

Defined in: [rx-model-vue/src/query-builder/theme/query-builder-theme.ts:11](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-vue/src/query-builder/theme/query-builder-theme.ts#L11)

QueryBuilder 主题接口（对齐 Angular 侧的 `QueryBuilderTheme`）。

定义各 UI 插槽的组件类型，允许替换为不同的 UI 库实现。
主题组件需遵循以下约定：

- 接受标准 props（字段、操作符、值等）；
- 同时支持 emit 事件和可选的 `xxxFn` 回调 prop（供动态组件注入使用）。

## Properties

### fieldSelector \{#fieldselector\}

```ts
fieldSelector: Component;
```

Defined in: [rx-model-vue/src/query-builder/theme/query-builder-theme.ts:13](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-vue/src/query-builder/theme/query-builder-theme.ts#L13)

字段选择器组件

---

### operatorSelector \{#operatorselector\}

```ts
operatorSelector: Component;
```

Defined in: [rx-model-vue/src/query-builder/theme/query-builder-theme.ts:15](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-vue/src/query-builder/theme/query-builder-theme.ts#L15)

操作符选择器组件

---

### valueInput \{#valueinput\}

```ts
valueInput: Component;
```

Defined in: [rx-model-vue/src/query-builder/theme/query-builder-theme.ts:17](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-vue/src/query-builder/theme/query-builder-theme.ts#L17)

值输入组件
