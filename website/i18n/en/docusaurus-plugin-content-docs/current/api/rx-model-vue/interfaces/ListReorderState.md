# ListReorderState

Defined in: packages/rx-model/dist/entity-list/manual-order-list.d.ts:15

判定列表能否拖拽排序时用到的列表状态

## Properties

### fixedQuery \{#fixedquery\}

```ts
readonly fixedQuery: ListFixedQuery | undefined;
```

Defined in: packages/rx-model/dist/entity-list/manual-order-list.d.ts:25

外部传入的固定查询

---

### fullyLoaded \{#fullyloaded\}

```ts
readonly fullyLoaded: boolean;
```

Defined in: packages/rx-model/dist/entity-list/manual-order-list.d.ts:27

排序域已全部加载：没有下一页且不在加载中

---

### hasDrafts \{#hasdrafts\}

```ts
readonly hasDrafts: boolean;
```

Defined in: packages/rx-model/dist/entity-list/manual-order-list.d.ts:31

存在未落库的草稿行

---

### hasPendingEdits \{#haspendingedits\}

```ts
readonly hasPendingEdits: boolean;
```

Defined in: packages/rx-model/dist/entity-list/manual-order-list.d.ts:33

存在未完成的单元格编辑写入

---

### hasReadonlyRows \{#hasreadonlyrows\}

```ts
readonly hasReadonlyRows: boolean;
```

Defined in: packages/rx-model/dist/entity-list/manual-order-list.d.ts:29

存在只读行（无编辑权限）

---

### hasUserFilter \{#hasuserfilter\}

```ts
readonly hasUserFilter: boolean;
```

Defined in: packages/rx-model/dist/entity-list/manual-order-list.d.ts:21

用户在筛选框里加了条件

---

### metadata \{#metadata\}

```ts
readonly metadata:
  | ManualOrderListMetadata
  | undefined;
```

Defined in: packages/rx-model/dist/entity-list/manual-order-list.d.ts:17

当前实体元数据；未注册实体为 `undefined`

---

### reorderPending \{#reorderpending\}

```ts
readonly reorderPending: boolean;
```

Defined in: packages/rx-model/dist/entity-list/manual-order-list.d.ts:35

上一次拖拽的重排还没落定

---

### selectMode \{#selectmode\}

```ts
readonly selectMode: boolean;
```

Defined in: packages/rx-model/dist/entity-list/manual-order-list.d.ts:23

列表处于关联选择模式

---

### sortOrder \{#sortorder\}

```ts
readonly sortOrder: "asc" | "desc" | "normal";
```

Defined in: packages/rx-model/dist/entity-list/manual-order-list.d.ts:19

列头排序状态；只有 `normal`（未按列排序）时显示的才是手动顺序
