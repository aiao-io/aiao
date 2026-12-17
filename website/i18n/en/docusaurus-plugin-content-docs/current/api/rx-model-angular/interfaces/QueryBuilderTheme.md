# QueryBuilderTheme

Defined in: [rx-model-angular/src/query-builder/theme/query-builder-theme.token.ts:13](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/theme/query-builder-theme.token.ts#L13)

QueryBuilder 主题接口

## Description

定义各 UI 插槽的组件类型，允许替换为不同的 UI 库实现

主题组件需遵循以下约定：

- 接受标准 signal inputs（字段、操作符、值等）
- 同时支持 output() 事件和可选的 onXxx 回调 input（供 NgComponentOutlet 使用）

## Properties

### fieldSelector \{#fieldselector\}

```ts
fieldSelector: Type<unknown>;
```

Defined in: [rx-model-angular/src/query-builder/theme/query-builder-theme.token.ts:15](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/theme/query-builder-theme.token.ts#L15)

字段选择器组件

---

### operatorSelector \{#operatorselector\}

```ts
operatorSelector: Type<unknown>;
```

Defined in: [rx-model-angular/src/query-builder/theme/query-builder-theme.token.ts:17](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/theme/query-builder-theme.token.ts#L17)

操作符选择器组件

---

### valueInput \{#valueinput\}

```ts
valueInput: Type<unknown>;
```

Defined in: [rx-model-angular/src/query-builder/theme/query-builder-theme.token.ts:19](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/theme/query-builder-theme.token.ts#L19)

值输入组件
