# AdminLayoutProps

Defined in: [rx-admin-vue/src/types.ts:15](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-vue/src/types.ts#L15)

[AdminLayout](/api/rx-admin-vue/variables/AdminShellProvider.md) 的属性；路由出口是默认插槽，其余扩展点见插槽签名。

## Properties

### hiddenHeaderWidgets? \{#hiddenheaderwidgets\}

```ts
readonly hiddenHeaderWidgets?: readonly WidgetKey[];
```

Defined in: [rx-admin-vue/src/types.ts:27](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-vue/src/types.ts#L27)

已移到其他区域的顶栏部件。

---

### menu \{#menu\}

```ts
readonly menu: readonly MenuNode<Component>[];
```

Defined in: [rx-admin-vue/src/types.ts:17](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-vue/src/types.ts#L17)

导航菜单。

---

### menuToggle? \{#menutoggle\}

```ts
readonly menuToggle?: boolean;
```

Defined in: [rx-admin-vue/src/types.ts:25](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-vue/src/types.ts#L25)

显式控制顶栏菜单开关的显示，缺省按「提供了 sidebar-end 插槽」推导；移动端始终显示。

---

### navigating? \{#navigating\}

```ts
readonly navigating?: boolean;
```

Defined in: [rx-admin-vue/src/types.ts:23](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-vue/src/types.ts#L23)

导航进行中（懒加载路由、loader），驱动顶部进度条与加载遮罩。

---

### navigationMenu? \{#navigationmenu\}

```ts
readonly navigationMenu?: readonly MenuNode<Component>[];
```

Defined in: [rx-admin-vue/src/types.ts:19](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-vue/src/types.ts#L19)

可见导航树，缺省使用完整菜单。完整菜单仍用于页签标题与命令面板。

---

### url \{#url\}

```ts
readonly url: string;
```

Defined in: [rx-admin-vue/src/types.ts:21](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-vue/src/types.ts#L21)

当前路由地址（路径 + 查询串），路由变化时外壳据此同步页签、标题与面包屑。
