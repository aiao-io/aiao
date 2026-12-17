# AdminTabbarComponent

Defined in: [rx-admin-angular/src/tabbar/tabbar.component.ts:33](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/tabbar/tabbar.component.ts#L33)

页签栏：多页签、固定、拖拽 / 键盘排序、右键菜单、中键关闭、滚轮横向滚动；
切换页面时自动滚到当前页签，放不下的页签收进最后的「更多页签」菜单。偏好关闭或还没有页签时不渲染。

## Constructors

### Constructor

```ts
new AdminTabbarComponent(): AdminTabbarComponent;
```

Defined in: [rx-admin-angular/src/tabbar/tabbar.component.ts:65](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/tabbar/tabbar.component.ts#L65)

#### Returns

`AdminTabbarComponent`

## Properties

### anchor \{#anchor\}

```ts
protected readonly anchor: WritableSignal<TabMenuAnchor | null>;
```

Defined in: [rx-admin-angular/src/tabbar/tabbar.component.ts:60](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/tabbar/tabbar.component.ts#L60)

---

### ChevronDown \{#chevrondown\}

```ts
protected readonly ChevronDown: typeof LucideChevronDown = LucideChevronDown;
```

Defined in: [rx-admin-angular/src/tabbar/tabbar.component.ts:61](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/tabbar/tabbar.component.ts#L61)

---

### contentClass \{#contentclass\}

```ts
protected readonly contentClass: "bg-base-100 rounded-box border-base-300 z-50 min-w-40 border p-1 shadow-lg outline-none" = MENU_CONTENT_CLASS;
```

Defined in: [rx-admin-angular/src/tabbar/tabbar.component.ts:43](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/tabbar/tabbar.component.ts#L43)

---

### hidden \{#hidden\}

```ts
protected readonly hidden: Signal<TabItem[]>;
```

Defined in: [rx-admin-angular/src/tabbar/tabbar.component.ts:52](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/tabbar/tabbar.component.ts#L52)

没有完整显示出来的页签，按页签顺序。

---

### icons \{#icons\}

```ts
protected readonly icons: Signal<Map<string, LucideIconInput | undefined>>;
```

Defined in: [rx-admin-angular/src/tabbar/tabbar.component.ts:57](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/tabbar/tabbar.component.ts#L57)

页签图标取自它所在地址对应的菜单节点。

---

### itemClass \{#itemclass\}

```ts
protected readonly itemClass: "rounded-field flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-1.5 text-start text-sm outline-none select-none data-[highlighted]:bg-base-200 data-[disabled]:cursor-default data-[disabled]:opacity-40" = MENU_ITEM_CLASS;
```

Defined in: [rx-admin-angular/src/tabbar/tabbar.component.ts:44](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/tabbar/tabbar.component.ts#L44)

---

### layout \{#layout\}

```ts
protected readonly layout: Signal<LayoutState>;
```

Defined in: [rx-admin-angular/src/tabbar/tabbar.component.ts:45](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/tabbar/tabbar.component.ts#L45)

---

### menu \{#menu\}

```ts
protected readonly menu: Signal<readonly MenuNode<LucideIconInput>[]>;
```

Defined in: [rx-admin-angular/src/tabbar/tabbar.component.ts:48](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/tabbar/tabbar.component.ts#L48)

---

### Pin \{#pin\}

```ts
protected readonly Pin: typeof LucidePin = LucidePin;
```

Defined in: [rx-admin-angular/src/tabbar/tabbar.component.ts:62](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/tabbar/tabbar.component.ts#L62)

---

### prefs \{#prefs\}

```ts
protected readonly prefs: Signal<AdminPreferences>;
```

Defined in: [rx-admin-angular/src/tabbar/tabbar.component.ts:46](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/tabbar/tabbar.component.ts#L46)

---

### t \{#t\}

```ts
protected readonly t: (key, params?) => string;
```

Defined in: [rx-admin-angular/src/tabbar/tabbar.component.ts:42](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/tabbar/tabbar.component.ts#L42)

翻译外壳文案。

#### Parameters

| Parameter | Type                                | Description |
| --------- | ----------------------------------- | ----------- |
| `key`     | `string`                            | 文案键。    |
| `params?` | `Record`&lt;`string`, `unknown`&gt; | ICU 参数。  |

#### Returns

`string`

---

### tabbar \{#tabbar\}

```ts
protected readonly tabbar: Signal<{
  draggable: boolean;
  enable: boolean;
  maxCount: number;
  middleClickToClose: boolean;
  persist: TabbarPersist;
  showIcon: boolean;
  showMaximize: boolean;
  styleType: TabbarStyle;
  visitHistory: boolean;
  wheelable: boolean;
}>;
```

Defined in: [rx-admin-angular/src/tabbar/tabbar.component.ts:49](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/tabbar/tabbar.component.ts#L49)

---

### tabsState \{#tabsstate\}

```ts
protected readonly tabsState: Signal<TabsState>;
```

Defined in: [rx-admin-angular/src/tabbar/tabbar.component.ts:47](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/tabbar/tabbar.component.ts#L47)

---

### visible \{#visible\}

```ts
protected readonly visible: Signal<boolean>;
```

Defined in: [rx-admin-angular/src/tabbar/tabbar.component.ts:50](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/tabbar/tabbar.component.ts#L50)

---

### X \{#x\}

```ts
protected readonly X: typeof LucideX = LucideX;
```

Defined in: [rx-admin-angular/src/tabbar/tabbar.component.ts:63](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/tabbar/tabbar.component.ts#L63)

## Methods

### activate() \{#activate\}

```ts
protected activate(event, key): void;
```

Defined in: [rx-admin-angular/src/tabbar/tabbar.component.ts:88](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/tabbar/tabbar.component.ts#L88)

#### Parameters

| Parameter | Type         |
| --------- | ------------ |
| `event`   | `MouseEvent` |
| `key`     | `string`     |

#### Returns

`void`

---

### close() \{#close\}

```ts
protected close(key): void;
```

Defined in: [rx-admin-angular/src/tabbar/tabbar.component.ts:84](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/tabbar/tabbar.component.ts#L84)

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `key`     | `string` |

#### Returns

`void`

---

### closeMenu() \{#closemenu\}

```ts
protected closeMenu(): void;
```

Defined in: [rx-admin-angular/src/tabbar/tabbar.component.ts:80](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/tabbar/tabbar.component.ts#L80)

#### Returns

`void`

---

### onAuxClick() \{#onauxclick\}

```ts
protected onAuxClick(
   event,
   key,
   pinned
): void;
```

Defined in: [rx-admin-angular/src/tabbar/tabbar.component.ts:121](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/tabbar/tabbar.component.ts#L121)

#### Parameters

| Parameter | Type         |
| --------- | ------------ |
| `event`   | `MouseEvent` |
| `key`     | `string`     |
| `pinned`  | `boolean`    |

#### Returns

`void`

---

### onContextMenu() \{#oncontextmenu\}

```ts
protected onContextMenu(event, key): void;
```

Defined in: [rx-admin-angular/src/tabbar/tabbar.component.ts:100](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/tabbar/tabbar.component.ts#L100)

#### Parameters

| Parameter | Type         |
| --------- | ------------ |
| `event`   | `MouseEvent` |
| `key`     | `string`     |

#### Returns

`void`

---

### onKeyDown() \{#onkeydown\}

```ts
protected onKeyDown(
   event,
   key,
   index
): void;
```

Defined in: [rx-admin-angular/src/tabbar/tabbar.component.ts:105](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/tabbar/tabbar.component.ts#L105)

#### Parameters

| Parameter | Type            |
| --------- | --------------- |
| `event`   | `KeyboardEvent` |
| `key`     | `string`        |
| `index`   | `number`        |

#### Returns

`void`

---

### onMouseDown() \{#onmousedown\}

```ts
protected onMouseDown(event): void;
```

Defined in: [rx-admin-angular/src/tabbar/tabbar.component.ts:117](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/tabbar/tabbar.component.ts#L117)

#### Parameters

| Parameter | Type         |
| --------- | ------------ |
| `event`   | `MouseEvent` |

#### Returns

`void`

---

### onWheel() \{#onwheel\}

```ts
protected onWheel(event): void;
```

Defined in: [rx-admin-angular/src/tabbar/tabbar.component.ts:128](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/tabbar/tabbar.component.ts#L128)

#### Parameters

| Parameter | Type         |
| --------- | ------------ |
| `event`   | `WheelEvent` |

#### Returns

`void`

---

### selectHidden() \{#selecthidden\}

```ts
protected selectHidden(event, key): void;
```

Defined in: [rx-admin-angular/src/tabbar/tabbar.component.ts:93](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/tabbar/tabbar.component.ts#L93)

「更多页签」里的条目：被点的页签可能正是当前页签（被用户滚出了视口），此时切换页面没有任何变化，只能直接把它滚回来。

#### Parameters

| Parameter | Type         |
| --------- | ------------ |
| `event`   | `MouseEvent` |
| `key`     | `string`     |

#### Returns

`void`
