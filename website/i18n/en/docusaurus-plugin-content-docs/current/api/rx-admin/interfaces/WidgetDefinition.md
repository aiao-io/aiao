# WidgetDefinition

Defined in: [rx-admin/src/widgets/widget-catalog.ts:7](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/widgets/widget-catalog.ts#L7)

应用登记的自定义顶栏部件：参与偏好里的顺序与显隐，内容由布局的渲染入口提供。

## Properties

### key \{#key\}

```ts
readonly key: string;
```

Defined in: [rx-admin/src/widgets/widget-catalog.ts:9](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/widgets/widget-catalog.ts#L9)

部件键，唯一，不得与内置部件重名。

---

### label? \{#label\}

```ts
readonly label?: string;
```

Defined in: [rx-admin/src/widgets/widget-catalog.ts:13](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/widgets/widget-catalog.ts#L13)

偏好里显示的字面量名称，缺省取部件键。

---

### labelKey? \{#labelkey\}

```ts
readonly labelKey?: string;
```

Defined in: [rx-admin/src/widgets/widget-catalog.ts:11](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/widgets/widget-catalog.ts#L11)

偏好里显示的名称翻译键，优先于 [WidgetDefinition.label](#label)。

---

### pinned? \{#pinned\}

```ts
readonly pinned?: boolean;
```

Defined in: [rx-admin/src/widgets/widget-catalog.ts:15](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/widgets/widget-catalog.ts#L15)

不可隐藏：偏好里的显隐按钮禁用，已保存的隐藏记录会被忽略。
