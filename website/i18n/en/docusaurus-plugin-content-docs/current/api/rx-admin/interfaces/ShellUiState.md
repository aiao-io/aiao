# ShellUiState

Defined in: [rx-admin/src/layout/ui-state.ts:5](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/ui-state.ts#L5)

外壳的瞬时界面状态，不持久化。

## Properties

### drawerOpen \{#draweropen\}

```ts
readonly drawerOpen: boolean;
```

Defined in: [rx-admin/src/layout/ui-state.ts:7](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/ui-state.ts#L7)

移动端侧栏抽屉是否打开。

---

### hasStatusBar \{#hasstatusbar\}

```ts
readonly hasStatusBar: boolean;
```

Defined in: [rx-admin/src/layout/ui-state.ts:19](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/ui-state.ts#L19)

应用是否提供了状态栏内容：由状态栏组件按扩展位是否有内容同步。

---

### headerDensity \{#headerdensity\}

```ts
readonly headerDensity: HeaderDensity;
```

Defined in: [rx-admin/src/layout/ui-state.ts:21](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/ui-state.ts#L21)

顶栏的疏密档：由顶栏按自身宽度同步（侧栏与停靠的偏好面板都会挤窄它），渲染前默认完整。

---

### hoverExpanded \{#hoverexpanded\}

```ts
readonly hoverExpanded: boolean;
```

Defined in: [rx-admin/src/layout/ui-state.ts:9](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/ui-state.ts#L9)

折叠的侧栏是否因悬停而临时展开。

---

### maximized \{#maximized\}

```ts
readonly maximized: boolean;
```

Defined in: [rx-admin/src/layout/ui-state.ts:11](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/ui-state.ts#L11)

内容最大化。

---

### navigating \{#navigating\}

```ts
readonly navigating: boolean;
```

Defined in: [rx-admin/src/layout/ui-state.ts:17](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/ui-state.ts#L17)

路由导航进行中（驱动顶部进度条与加载遮罩）。

---

### preferencesOpen \{#preferencesopen\}

```ts
readonly preferencesOpen: boolean;
```

Defined in: [rx-admin/src/layout/ui-state.ts:13](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/ui-state.ts#L13)

偏好抽屉是否打开。

---

### refreshKey \{#refreshkey\}

```ts
readonly refreshKey: number;
```

Defined in: [rx-admin/src/layout/ui-state.ts:15](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/ui-state.ts#L15)

页面刷新计数：作为内容区的 key，变化即重建当前页面。
