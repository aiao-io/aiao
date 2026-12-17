# SidebarDrag

Defined in: [rx-admin/src/layout/sidebar-drag.ts:18](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/sidebar-drag.ts#L18)

一次侧栏宽度拖拽。

## Remarks

拖动期间只把预览宽度写在侧栏占位元素的 CSS 变量上，不改偏好、不通知订阅者，
外壳与页面不会随指针移动而重渲染；松手时一次性提交到偏好（落盘同样只有一次）。
占位元素同时带上 `data-resizing`，样式据此关掉宽度过渡，侧栏才能紧跟指针而不是被动画拖在后面。

## Constructors

### Constructor

```ts
new SidebarDrag(
   preferences,
   handle,
   startX
): SidebarDrag;
```

Defined in: [rx-admin/src/layout/sidebar-drag.ts:38](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/sidebar-drag.ts#L38)

开始一次拖动，宽度以此刻的偏好宽度为起点。

#### Parameters

| Parameter     | Type                                                            | Description                                                     |
| ------------- | --------------------------------------------------------------- | --------------------------------------------------------------- |
| `preferences` | [`PreferencesStore`](/api/rx-admin/classes/PreferencesStore.md) | 松手时提交宽度的偏好存储。                                      |
| `handle`      | `Element`                                                       | 拖拽手柄，必须渲染在侧栏占位元素（`.admin-sidebar-slot`）之内。 |
| `startX`      | `number`                                                        | 按下时的指针横坐标。                                            |

#### Returns

`SidebarDrag`

#### Throws

手柄不在侧栏占位元素内时抛错。

## Accessors

### width \{#width\}

#### Get Signature

```ts
get width(): number;
```

Defined in: [rx-admin/src/layout/sidebar-drag.ts:27](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/sidebar-drag.ts#L27)

当前宽度：拖动中是预览值，结束后停在最后一次的值。

##### Returns

`number`

## Methods

### cancel() \{#cancel\}

```ts
cancel(): void;
```

Defined in: [rx-admin/src/layout/sidebar-drag.ts:71](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/sidebar-drag.ts#L71)

放弃：撤掉预览，偏好保持拖动前的宽度。重复调用无效。

#### Returns

`void`

---

### end() \{#end\}

```ts
end(): void;
```

Defined in: [rx-admin/src/layout/sidebar-drag.ts:62](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/sidebar-drag.ts#L62)

松手：把预览宽度提交到偏好，并撤掉预览。重复调用无效。

#### Returns

`void`

---

### move() \{#move\}

```ts
move(clientX): number;
```

Defined in: [rx-admin/src/layout/sidebar-drag.ts:53](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/layout/sidebar-drag.ts#L53)

指针移动：按位移换算宽度（限制在 [SIDEBAR\_WIDTH\_RANGE](/api/rx-admin/variables/SIDEBAR_WIDTH_RANGE.md)）并预览。

#### Parameters

| Parameter | Type     | Description      |
| --------- | -------- | ---------------- |
| `clientX` | `number` | 指针当前横坐标。 |

#### Returns

`number`

预览宽度（px）；拖动已结束时原样返回最后一次的宽度。
