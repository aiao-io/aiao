# EntityRowNavigatorOptions

Defined in: packages/rx-model/dist/entity-table/vtable/row-navigator.d.ts:23

[createEntityRowNavigator](/api/rx-model-angular/functions/createEntityRowNavigator.md) 的选项。

## Properties

### host \{#host\}

```ts
readonly host: HTMLElement;
```

Defined in: packages/rx-model/dist/entity-table/vtable/row-navigator.d.ts:25

承载这一层的宿主元素（放在表格挂载容器之外，键盘事件不进画布的 keydown 处理）。

---

### i18n? \{#i18n\}

```ts
readonly i18n?: ModelI18n;
```

Defined in: packages/rx-model/dist/entity-table/vtable/row-navigator.d.ts:31

翻译运行时；缺省用内置中文目录。

---

### idField \{#idfield\}

```ts
readonly idField: string;
```

Defined in: packages/rx-model/dist/entity-table/vtable/row-navigator.d.ts:29

主键字段名。

---

### table \{#table\}

```ts
readonly table: ListTableAll;
```

Defined in: packages/rx-model/dist/entity-table/vtable/row-navigator.d.ts:27

表格实例：滚到当前行、取行的位置、监听画布滚动与图标点击。

## Methods

### loadMore()? \{#loadmore\}

```ts
loadMore?(): void;
```

Defined in: packages/rx-model/dist/entity-table/vtable/row-navigator.d.ts:35

移到已加载区域末尾再向下时请求下一批。

#### Returns

`void`

---

### onAction() \{#onaction\}

```ts
onAction(icon, record): void;
```

Defined in: packages/rx-model/dist/entity-table/vtable/row-navigator.d.ts:33

行内操作触发（键盘或按钮），交出画布图标名与行记录。

#### Parameters

| Parameter | Type                                                                               |
| --------- | ---------------------------------------------------------------------------------- |
| `icon`    | [`EntityRowActionIcon`](/api/rx-model-angular/type-aliases/EntityRowActionIcon.md) |
| `record`  | [`EntityTableRecord`](/api/rx-model-angular/interfaces/EntityTableRecord.md)       |

#### Returns

`void`
