# ShellUi

Defined in: [rx-admin/src/layout/ui-state.ts:36](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/ui-state.ts#L36)

外壳瞬时界面状态的持有者与动作集合。

## Implements

- [`ReadableStore`](/api/rx-admin/interfaces/ReadableStore.md)&lt;[`ShellUiState`](/api/rx-admin/interfaces/ShellUiState.md)&gt;

## Constructors

### Constructor

```ts
new ShellUi(): ShellUi;
```

#### Returns

`ShellUi`

## Accessors

### changes$ \{#changes\}

#### Get Signature

```ts
get changes$(): Observable<ShellUiState>;
```

Defined in: [rx-admin/src/layout/ui-state.ts:45](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/ui-state.ts#L45)

回放当前状态并推送后续变更。

##### Returns

`Observable`&lt;[`ShellUiState`](/api/rx-admin/interfaces/ShellUiState.md)&gt;

回放当前值并推送后续变更的可观察对象。

#### Implementation of

[`ReadableStore`](/api/rx-admin/interfaces/ReadableStore.md).[`changes$`](/api/rx-admin/interfaces/ReadableStore.md#changes)

---

### value \{#value\}

#### Get Signature

```ts
get value(): ShellUiState;
```

Defined in: [rx-admin/src/layout/ui-state.ts:40](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/ui-state.ts#L40)

当前状态的快照。

##### Returns

[`ShellUiState`](/api/rx-admin/interfaces/ShellUiState.md)

当前值的同步快照。

#### Implementation of

[`ReadableStore`](/api/rx-admin/interfaces/ReadableStore.md).[`value`](/api/rx-admin/interfaces/ReadableStore.md#value)

## Methods

### refresh() \{#refresh\}

```ts
refresh(): void;
```

Defined in: [rx-admin/src/layout/ui-state.ts:101](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/ui-state.ts#L101)

刷新当前页面：递增刷新计数，内容区据此重建。

#### Returns

`void`

---

### setDrawer() \{#setdrawer\}

```ts
setDrawer(open): void;
```

Defined in: [rx-admin/src/layout/ui-state.ts:67](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/ui-state.ts#L67)

设置移动端侧栏抽屉。

#### Parameters

| Parameter | Type      | Description |
| --------- | --------- | ----------- |
| `open`    | `boolean` | 是否打开。  |

#### Returns

`void`

---

### setHasStatusBar() \{#sethasstatusbar\}

```ts
setHasStatusBar(hasStatusBar): void;
```

Defined in: [rx-admin/src/layout/ui-state.ts:117](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/ui-state.ts#L117)

标记应用是否提供了状态栏内容；状态栏组件按左右扩展位是否有内容同步，布局据此决定是否渲染状态栏。

#### Parameters

| Parameter      | Type      | Description  |
| -------------- | --------- | ------------ |
| `hasStatusBar` | `boolean` | 是否有内容。 |

#### Returns

`void`

---

### setHeaderDensity() \{#setheaderdensity\}

```ts
setHeaderDensity(headerDensity): void;
```

Defined in: [rx-admin/src/layout/ui-state.ts:125](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/ui-state.ts#L125)

同步顶栏的疏密档；顶栏组件按自身宽度（`observeHeaderDensity`）回报。

#### Parameters

| Parameter       | Type                                                           | Description |
| --------------- | -------------------------------------------------------------- | ----------- |
| `headerDensity` | [`HeaderDensity`](/api/rx-admin/type-aliases/HeaderDensity.md) | 疏密档。    |

#### Returns

`void`

---

### setHoverExpanded() \{#sethoverexpanded\}

```ts
setHoverExpanded(expanded): void;
```

Defined in: [rx-admin/src/layout/ui-state.ts:75](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/ui-state.ts#L75)

设置折叠侧栏的悬停展开。

#### Parameters

| Parameter  | Type      | Description |
| ---------- | --------- | ----------- |
| `expanded` | `boolean` | 是否展开。  |

#### Returns

`void`

---

### setMaximized() \{#setmaximized\}

```ts
setMaximized(maximized): void;
```

Defined in: [rx-admin/src/layout/ui-state.ts:88](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/ui-state.ts#L88)

设置内容最大化。

#### Parameters

| Parameter   | Type      | Description  |
| ----------- | --------- | ------------ |
| `maximized` | `boolean` | 是否最大化。 |

#### Returns

`void`

---

### setNavigating() \{#setnavigating\}

```ts
setNavigating(navigating): void;
```

Defined in: [rx-admin/src/layout/ui-state.ts:109](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/ui-state.ts#L109)

标记导航进行中。

#### Parameters

| Parameter    | Type      | Description  |
| ------------ | --------- | ------------ |
| `navigating` | `boolean` | 是否进行中。 |

#### Returns

`void`

---

### setPreferencesOpen() \{#setpreferencesopen\}

```ts
setPreferencesOpen(open): void;
```

Defined in: [rx-admin/src/layout/ui-state.ts:96](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/ui-state.ts#L96)

打开 / 关闭偏好抽屉。

#### Parameters

| Parameter | Type      | Description |
| --------- | --------- | ----------- |
| `open`    | `boolean` | 是否打开。  |

#### Returns

`void`

---

### subscribe() \{#subscribe\}

```ts
subscribe(listener): () => void;
```

Defined in: [rx-admin/src/layout/ui-state.ts:54](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/ui-state.ts#L54)

订阅后续变更。

#### Parameters

| Parameter  | Type                | Description |
| ---------- | ------------------- | ----------- |
| `listener` | (`value`) => `void` | 变更回调。  |

#### Returns

退订函数。

() => `void`

#### Implementation of

[`ReadableStore`](/api/rx-admin/interfaces/ReadableStore.md).[`subscribe`](/api/rx-admin/interfaces/ReadableStore.md#subscribe)

---

### toggleDrawer() \{#toggledrawer\}

```ts
toggleDrawer(): void;
```

Defined in: [rx-admin/src/layout/ui-state.ts:59](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/ui-state.ts#L59)

切换移动端侧栏抽屉。

#### Returns

`void`

---

### toggleMaximize() \{#togglemaximize\}

```ts
toggleMaximize(): void;
```

Defined in: [rx-admin/src/layout/ui-state.ts:80](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/ui-state.ts#L80)

切换内容最大化。

#### Returns

`void`
