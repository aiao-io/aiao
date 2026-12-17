# EntityRowNavigator

Defined in: [rx-model/src/entity-table/vtable/row-navigator.ts:137](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/vtable/row-navigator.ts#L137)

行级键盘入口：只渲染当前行的无障碍 DOM，与表格记录同步。

## Remarks

键位：上下方向键逐行移动（到已加载区域末尾再按下请求下一批，新行到达后移过去），Home / End 到首尾，
Enter 打开详情（与指针点「查看」图标同一动作），左右方向键在行与行内操作按钮之间移动，按钮上 Esc 回到行。
不绑定画布已占用的键（Delete / Backspace 清除单元格、Enter / Space 切换布尔单元格只在画布焦点上生效），
这一层也不在表格挂载容器里，画布的 keydown 处理收不到它的事件。

## Constructors

### Constructor

```ts
new EntityRowNavigator(options): EntityRowNavigator;
```

Defined in: [rx-model/src/entity-table/vtable/row-navigator.ts:156](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/vtable/row-navigator.ts#L156)

#### Parameters

| Parameter | Type                                                                                 |
| --------- | ------------------------------------------------------------------------------------ |
| `options` | [`EntityRowNavigatorOptions`](/api/rx-model/interfaces/EntityRowNavigatorOptions.md) |

#### Returns

`EntityRowNavigator`

## Methods

### destroy() \{#destroy\}

```ts
destroy(): void;
```

Defined in: [rx-model/src/entity-table/vtable/row-navigator.ts:217](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/vtable/row-navigator.ts#L217)

移除整层 DOM 并退订语言变化。

#### Returns

`void`

---

### restoreFocus() \{#restorefocus\}

```ts
restoreFocus(options?): void;
```

Defined in: [rx-model/src/entity-table/vtable/row-navigator.ts:199](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/vtable/row-navigator.ts#L199)

关闭由键盘打开的详情或删除确认之后，把焦点放回原来那一行。

#### Parameters

| Parameter  | Type                                                                           | Description |
| ---------- | ------------------------------------------------------------------------------ | ----------- |
| `options?` | [`RestoreRowFocusOptions`](/api/rx-model/interfaces/RestoreRowFocusOptions.md) | 回位选项    |

#### Returns

`void`

#### Remarks

只对键盘触发的行内操作生效；指针点画布图标打开的对话框关闭时什么都不做。

---

### update() \{#update\}

```ts
update(records, columns): void;
```

Defined in: [rx-model/src/entity-table/vtable/row-navigator.ts:175](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/vtable/row-navigator.ts#L175)

同步表格记录与列定义（记录或列变化时调用）。

#### Parameters

| Parameter | Type                                                                            | Description        |
| --------- | ------------------------------------------------------------------------------- | ------------------ |
| `records` | readonly [`EntityTableRecord`](/api/rx-model/interfaces/EntityTableRecord.md)[] | 当前交给表格的记录 |
| `columns` | readonly `Column`[]                                                             | 当前列定义         |

#### Returns

`void`
