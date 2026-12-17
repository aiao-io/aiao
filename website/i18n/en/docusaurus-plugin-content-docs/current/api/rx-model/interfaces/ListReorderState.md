# ListReorderState

Defined in: [rx-model/src/entity-list/manual-order-list.ts:32](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/manual-order-list.ts#L32)

判定列表能否拖拽排序时用到的列表状态

## Properties

### fixedQuery \{#fixedquery\}

```ts
readonly fixedQuery: ListFixedQuery | undefined;
```

Defined in: [rx-model/src/entity-list/manual-order-list.ts:42](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/manual-order-list.ts#L42)

外部传入的固定查询

---

### fullyLoaded \{#fullyloaded\}

```ts
readonly fullyLoaded: boolean;
```

Defined in: [rx-model/src/entity-list/manual-order-list.ts:44](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/manual-order-list.ts#L44)

排序域已全部加载：没有下一页且不在加载中

---

### hasDrafts \{#hasdrafts\}

```ts
readonly hasDrafts: boolean;
```

Defined in: [rx-model/src/entity-list/manual-order-list.ts:48](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/manual-order-list.ts#L48)

存在未落库的草稿行

---

### hasPendingEdits \{#haspendingedits\}

```ts
readonly hasPendingEdits: boolean;
```

Defined in: [rx-model/src/entity-list/manual-order-list.ts:50](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/manual-order-list.ts#L50)

存在未完成的单元格编辑写入

---

### hasReadonlyRows \{#hasreadonlyrows\}

```ts
readonly hasReadonlyRows: boolean;
```

Defined in: [rx-model/src/entity-list/manual-order-list.ts:46](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/manual-order-list.ts#L46)

存在只读行（无编辑权限）

---

### hasUserFilter \{#hasuserfilter\}

```ts
readonly hasUserFilter: boolean;
```

Defined in: [rx-model/src/entity-list/manual-order-list.ts:38](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/manual-order-list.ts#L38)

用户在筛选框里加了条件

---

### metadata \{#metadata\}

```ts
readonly metadata:
  | ManualOrderListMetadata
  | undefined;
```

Defined in: [rx-model/src/entity-list/manual-order-list.ts:34](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/manual-order-list.ts#L34)

当前实体元数据；未注册实体为 `undefined`

---

### reorderPending \{#reorderpending\}

```ts
readonly reorderPending: boolean;
```

Defined in: [rx-model/src/entity-list/manual-order-list.ts:52](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/manual-order-list.ts#L52)

上一次拖拽的重排还没落定

---

### selectMode \{#selectmode\}

```ts
readonly selectMode: boolean;
```

Defined in: [rx-model/src/entity-list/manual-order-list.ts:40](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/manual-order-list.ts#L40)

列表处于关联选择模式

---

### sortOrder \{#sortorder\}

```ts
readonly sortOrder: "asc" | "desc" | "normal";
```

Defined in: [rx-model/src/entity-list/manual-order-list.ts:36](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/manual-order-list.ts#L36)

列头排序状态；只有 `normal`（未按列排序）时显示的才是手动顺序
