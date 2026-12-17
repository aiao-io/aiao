# EntityRowNavigatorOptions

Defined in: [rx-model/src/entity-table/vtable/row-navigator.ts:27](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/vtable/row-navigator.ts#L27)

[createEntityRowNavigator](/api/rx-model/functions/createEntityRowNavigator.md) 的选项。

## Properties

### host \{#host\}

```ts
readonly host: HTMLElement;
```

Defined in: [rx-model/src/entity-table/vtable/row-navigator.ts:29](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/vtable/row-navigator.ts#L29)

承载这一层的宿主元素（放在表格挂载容器之外，键盘事件不进画布的 keydown 处理）。

---

### i18n? \{#i18n\}

```ts
readonly i18n?: ModelI18n;
```

Defined in: [rx-model/src/entity-table/vtable/row-navigator.ts:35](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/vtable/row-navigator.ts#L35)

翻译运行时；缺省用内置中文目录。

---

### idField \{#idfield\}

```ts
readonly idField: string;
```

Defined in: [rx-model/src/entity-table/vtable/row-navigator.ts:33](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/vtable/row-navigator.ts#L33)

主键字段名。

---

### table \{#table\}

```ts
readonly table: ListTableAll;
```

Defined in: [rx-model/src/entity-table/vtable/row-navigator.ts:31](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/vtable/row-navigator.ts#L31)

表格实例：滚到当前行、取行的位置、监听画布滚动与图标点击。

## Methods

### loadMore()? \{#loadmore\}

```ts
loadMore?(): void;
```

Defined in: [rx-model/src/entity-table/vtable/row-navigator.ts:39](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/vtable/row-navigator.ts#L39)

移到已加载区域末尾再向下时请求下一批。

#### Returns

`void`

---

### onAction() \{#onaction\}

```ts
onAction(icon, record): void;
```

Defined in: [rx-model/src/entity-table/vtable/row-navigator.ts:37](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/vtable/row-navigator.ts#L37)

行内操作触发（键盘或按钮），交出画布图标名与行记录。

#### Parameters

| Parameter | Type                                                                       |
| --------- | -------------------------------------------------------------------------- |
| `icon`    | [`EntityRowActionIcon`](/api/rx-model/type-aliases/EntityRowActionIcon.md) |
| `record`  | [`EntityTableRecord`](/api/rx-model/interfaces/EntityTableRecord.md)       |

#### Returns

`void`
