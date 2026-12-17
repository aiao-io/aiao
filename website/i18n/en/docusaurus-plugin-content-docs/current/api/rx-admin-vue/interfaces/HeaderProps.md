# HeaderProps

Defined in: [rx-admin-vue/src/types.ts:63](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-vue/src/types.ts#L63)

[Header](/api/rx-admin-vue/variables/AdminShellProvider.md) 的属性；品牌图标、扩展内容与自定义部件走 `brand-icon` / `start` / `end` / `header-widget` 插槽。

## Properties

### alwaysToggleSidebar? \{#alwaystogglesidebar\}

```ts
readonly alwaysToggleSidebar?: boolean;
```

Defined in: [rx-admin-vue/src/types.ts:67](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-vue/src/types.ts#L67)

只要显示侧栏，就在顶栏保留开关。

---

### hiddenWidgets? \{#hiddenwidgets\}

```ts
readonly hiddenWidgets?: readonly WidgetKey[];
```

Defined in: [rx-admin-vue/src/types.ts:71](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-vue/src/types.ts#L71)

已移到其他区域的部件。

---

### menu \{#menu\}

```ts
readonly menu: readonly MenuNode<Component>[];
```

Defined in: [rx-admin-vue/src/types.ts:65](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-vue/src/types.ts#L65)

菜单树（顶部导航模式渲染为水平菜单）。

---

### menuToggle? \{#menutoggle\}

```ts
readonly menuToggle?: boolean;
```

Defined in: [rx-admin-vue/src/types.ts:69](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-vue/src/types.ts#L69)

显式控制菜单开关的显示（覆盖 [alwaysToggleSidebar](#alwaystogglesidebar) 的推导）；移动端始终显示。
