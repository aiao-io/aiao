# WidgetCatalog

Defined in: [rx-admin/src/widgets/widget-catalog.ts:27](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/widgets/widget-catalog.ts#L27)

内置与自定义顶栏部件的汇总。

## Properties

### custom \{#custom\}

```ts
readonly custom: ReadonlyMap<string, WidgetDefinition>;
```

Defined in: [rx-admin/src/widgets/widget-catalog.ts:33](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/widgets/widget-catalog.ts#L33)

自定义部件的登记信息，键为部件键。

---

### order \{#order\}

```ts
readonly order: readonly WidgetKey[];
```

Defined in: [rx-admin/src/widgets/widget-catalog.ts:29](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/widgets/widget-catalog.ts#L29)

默认顺序：设置入口最后，其余内置部件在前，自定义部件按登记顺序在后。

---

### pinned \{#pinned\}

```ts
readonly pinned: readonly WidgetKey[];
```

Defined in: [rx-admin/src/widgets/widget-catalog.ts:31](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/widgets/widget-catalog.ts#L31)

不可隐藏的部件：内置的设置入口，加上登记时标记为不可隐藏的自定义部件。
