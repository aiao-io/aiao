# EntityTableHandle

Defined in: [rx-model/src/entity-table/interfaces.ts:85](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/interfaces.ts#L85)

实体表格的命令面：三端 `EntityTable` 组件对外暴露的同一组命令。

## Remarks

React 经 `ref`（`forwardRef` + `useImperativeHandle`）、Vue 经 `defineExpose`、Angular 即组件实例
本身（`EntityTableComponent implements EntityTableHandle`）。三端各自另有的公开成员（Angular 的
input / output、Vue 暴露给内部父组件的状态）不在契约内，按本类型写的调用方与 mock 三端通用。

## Properties

### tableInstance \{#tableinstance\}

```ts
readonly tableInstance: ListTableAll | null;
```

Defined in: [rx-model/src/entity-table/interfaces.ts:87](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/interfaces.ts#L87)

当前 VTable 表格实例；未初始化时为 `null`。

## Methods

### changeCellValue() \{#changecellvalue\}

```ts
changeCellValue(
   col,
   row,
   value
): void;
```

Defined in: [rx-model/src/entity-table/interfaces.ts:89](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/interfaces.ts#L89)

从业务层回滚单元格值（校验失败时恢复原值）。

#### Parameters

| Parameter | Type      |
| --------- | --------- |
| `col`     | `number`  |
| `row`     | `number`  |
| `value`   | `unknown` |

#### Returns

`void`

---

### redrawTheme() \{#redrawtheme\}

```ts
redrawTheme(): void;
```

Defined in: [rx-model/src/entity-table/interfaces.ts:91](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/interfaces.ts#L91)

用当前暗色模式与 CSS 变量重绘主题。

#### Returns

`void`

---

### restoreRecords() \{#restorerecords\}

```ts
restoreRecords(): void;
```

Defined in: [rx-model/src/entity-table/interfaces.ts:93](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/interfaces.ts#L93)

把行恢复成最近一次交给表格的顺序（拖放被拒或落库失败时调用）。

#### Returns

`void`

---

### restoreRowFocus() \{#restorerowfocus\}

```ts
restoreRowFocus(options?): void;
```

Defined in: [rx-model/src/entity-table/interfaces.ts:101](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/interfaces.ts#L101)

关闭由行级键盘入口打开的详情或删除确认之后，把焦点放回原来那一行（按记录标识，US-546）。

#### Parameters

| Parameter  | Type                                                                           | Description                                                      |
| ---------- | ------------------------------------------------------------------------------ | ---------------------------------------------------------------- |
| `options?` | [`RestoreRowFocusOptions`](/api/rx-model/interfaces/RestoreRowFocusOptions.md) | 回位选项；`removed: true` 表示这条记录已确认删除，焦点落到相邻行 |

#### Returns

`void`

#### Remarks

指针点画布图标打开的对话框关闭时什么都不做。
