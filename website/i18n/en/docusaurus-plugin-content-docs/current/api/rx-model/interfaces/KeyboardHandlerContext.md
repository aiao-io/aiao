# KeyboardHandlerContext

Defined in: [rx-model/src/entity-table/vtable/table-keyboard.ts:8](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/vtable/table-keyboard.ts#L8)

键盘处理上下文 — 由组件提供回调

## Methods

### getColDef() \{#getcoldef\}

```ts
getColDef(col):
  | {
  cellType?: string;
  field?: string;
}
  | undefined;
```

Defined in: [rx-model/src/entity-table/vtable/table-keyboard.ts:19](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/vtable/table-keyboard.ts#L19)

按列索引获取列定义（原样返回列定义对象：布尔切换还要读其上的列级只读标记）

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `col`     | `number` |

#### Returns

##### Type Literal

```ts
{
  cellType?: string;
  field?: string;
}
```

###### cellType?

```ts
cellType?: string;
```

单元格类型

###### field?

```ts
field?: string;
```

字段名

---

`undefined`

---

### getSelectedCell() \{#getselectedcell\}

```ts
getSelectedCell():
  | {
  col: number;
  row: number;
}
  | null;
```

Defined in: [rx-model/src/entity-table/vtable/table-keyboard.ts:12](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/vtable/table-keyboard.ts#L12)

获取当前选中单元格坐标

#### Returns

##### Type Literal

```ts
{
  col: number;
  row: number;
}
```

###### col

```ts
col: number;
```

列索引

###### row

```ts
row: number;
```

行索引

---

`null`

---

### getTable() \{#gettable\}

```ts
getTable(): ListTableAll | null;
```

Defined in: [rx-model/src/entity-table/vtable/table-keyboard.ts:10](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/vtable/table-keyboard.ts#L10)

获取当前表格实例

#### Returns

`ListTableAll` \| `null`

---

### onCellChange() \{#oncellchange\}

```ts
onCellChange(
   col,
   row,
   value
): void;
```

Defined in: [rx-model/src/entity-table/vtable/table-keyboard.ts:34](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/vtable/table-keyboard.ts#L34)

单元格值变更回调

#### Parameters

| Parameter | Type      |
| --------- | --------- |
| `col`     | `number`  |
| `row`     | `number`  |
| `value`   | `unknown` |

#### Returns

`void`

---

### onCopy() \{#oncopy\}

```ts
onCopy(): void;
```

Defined in: [rx-model/src/entity-table/vtable/table-keyboard.ts:28](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/vtable/table-keyboard.ts#L28)

复制回调

#### Returns

`void`

---

### onDelete() \{#ondelete\}

```ts
onDelete(): void;
```

Defined in: [rx-model/src/entity-table/vtable/table-keyboard.ts:32](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/vtable/table-keyboard.ts#L32)

删除回调

#### Returns

`void`

---

### onPaste() \{#onpaste\}

```ts
onPaste(): void;
```

Defined in: [rx-model/src/entity-table/vtable/table-keyboard.ts:30](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/vtable/table-keyboard.ts#L30)

粘贴回调

#### Returns

`void`
