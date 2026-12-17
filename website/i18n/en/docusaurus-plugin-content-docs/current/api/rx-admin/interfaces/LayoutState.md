# LayoutState

Defined in: [rx-admin/src/layout/layout-state.ts:18](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/layout-state.ts#L18)

推导出的布局，三端壳按它渲染，不再各自判断。

## Properties

### brandInHeader \{#brandinheader\}

```ts
readonly brandInHeader: boolean;
```

Defined in: [rx-admin/src/layout/layout-state.ts:38](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/layout-state.ts#L38)

Logo 放在顶栏（顶部导航与顶栏+侧栏）而不是侧栏头部。

---

### contentMaxWidth \{#contentmaxwidth\}

```ts
readonly contentMaxWidth: number | null;
```

Defined in: [rx-admin/src/layout/layout-state.ts:54](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/layout-state.ts#L54)

内容区最大宽度（px），`null` 不限。

---

### contentPadding \{#contentpadding\}

```ts
readonly contentPadding: object;
```

Defined in: [rx-admin/src/layout/layout-state.ts:56](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/layout-state.ts#L56)

内容区四向内边距（px）。

#### bottom

```ts
readonly bottom: number;
```

#### left

```ts
readonly left: number;
```

#### right

```ts
readonly right: number;
```

#### top

```ts
readonly top: number;
```

---

### footerFixed \{#footerfixed\}

```ts
readonly footerFixed: boolean;
```

Defined in: [rx-admin/src/layout/layout-state.ts:48](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/layout-state.ts#L48)

页脚固定在视口底部。

---

### footerHeight \{#footerheight\}

```ts
readonly footerHeight: number;
```

Defined in: [rx-admin/src/layout/layout-state.ts:50](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/layout-state.ts#L50)

页脚高度（px）。

---

### headerHeight \{#headerheight\}

```ts
readonly headerHeight: number;
```

Defined in: [rx-admin/src/layout/layout-state.ts:34](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/layout-state.ts#L34)

顶栏高度（px）。

---

### headerMenu \{#headermenu\}

```ts
readonly headerMenu: boolean;
```

Defined in: [rx-admin/src/layout/layout-state.ts:36](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/layout-state.ts#L36)

顶栏渲染水平菜单。

---

### mode \{#mode\}

```ts
readonly mode: LayoutMode;
```

Defined in: [rx-admin/src/layout/layout-state.ts:20](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/layout-state.ts#L20)

生效的布局模式（移动端一律按侧栏导航，侧栏以抽屉呈现）。

---

### semiDarkHeader \{#semidarkheader\}

```ts
readonly semiDarkHeader: boolean;
```

Defined in: [rx-admin/src/layout/layout-state.ts:65](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/layout-state.ts#L65)

顶栏使用半深色。

---

### semiDarkSidebar \{#semidarksidebar\}

```ts
readonly semiDarkSidebar: boolean;
```

Defined in: [rx-admin/src/layout/layout-state.ts:63](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/layout-state.ts#L63)

侧栏使用半深色。

---

### showBreadcrumb \{#showbreadcrumb\}

```ts
readonly showBreadcrumb: boolean;
```

Defined in: [rx-admin/src/layout/layout-state.ts:42](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/layout-state.ts#L42)

是否显示面包屑。

---

### showFooter \{#showfooter\}

```ts
readonly showFooter: boolean;
```

Defined in: [rx-admin/src/layout/layout-state.ts:46](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/layout-state.ts#L46)

是否显示页脚。

---

### showHeader \{#showheader\}

```ts
readonly showHeader: boolean;
```

Defined in: [rx-admin/src/layout/layout-state.ts:32](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/layout-state.ts#L32)

是否渲染顶栏。

---

### showMenuToggle \{#showmenutoggle\}

```ts
readonly showMenuToggle: boolean;
```

Defined in: [rx-admin/src/layout/layout-state.ts:40](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/layout-state.ts#L40)

顶栏显示菜单开关按钮。

---

### showSidebar \{#showsidebar\}

```ts
readonly showSidebar: boolean;
```

Defined in: [rx-admin/src/layout/layout-state.ts:22](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/layout-state.ts#L22)

是否渲染侧栏。

---

### showStatusBar \{#showstatusbar\}

```ts
readonly showStatusBar: boolean;
```

Defined in: [rx-admin/src/layout/layout-state.ts:52](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/layout-state.ts#L52)

是否显示底部状态栏：应用提供了内容就显示，不随页脚、内容最大化、布局模式与窄屏隐藏。

---

### showTabbar \{#showtabbar\}

```ts
readonly showTabbar: boolean;
```

Defined in: [rx-admin/src/layout/layout-state.ts:44](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/layout-state.ts#L44)

是否显示页签栏。

---

### sidebarCollapsed \{#sidebarcollapsed\}

```ts
readonly sidebarCollapsed: boolean;
```

Defined in: [rx-admin/src/layout/layout-state.ts:26](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/layout-state.ts#L26)

侧栏折叠为图标轨（仅桌面）。

---

### sidebarDrawer \{#sidebardrawer\}

```ts
readonly sidebarDrawer: boolean;
```

Defined in: [rx-admin/src/layout/layout-state.ts:24](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/layout-state.ts#L24)

侧栏以抽屉（覆盖层）呈现。

---

### sidebarExpandedWidth \{#sidebarexpandedwidth\}

```ts
readonly sidebarExpandedWidth: number;
```

Defined in: [rx-admin/src/layout/layout-state.ts:30](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/layout-state.ts#L30)

侧栏展开宽度（px），悬停展开与抽屉使用。

---

### sidebarWidth \{#sidebarwidth\}

```ts
readonly sidebarWidth: number;
```

Defined in: [rx-admin/src/layout/layout-state.ts:28](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/layout-state.ts#L28)

侧栏占位宽度（px）：折叠取折叠宽度，抽屉不占位。
