# PendingWrite

Defined in: packages/rx-model/dist/entity-table/interfaces.d.ts:52

剪贴板/批量写入的待提交操作

## Properties

### col \{#col\}

```ts
col: number;
```

Defined in: packages/rx-model/dist/entity-table/interfaces.d.ts:54

目标列索引

---

### field \{#field\}

```ts
field: string;
```

Defined in: packages/rx-model/dist/entity-table/interfaces.d.ts:60

目标列字段名

---

### record \{#record\}

```ts
record: EntityTableRecord;
```

Defined in: packages/rx-model/dist/entity-table/interfaces.d.ts:62

目标行记录快照（写入时刻）

---

### row \{#row\}

```ts
row: number;
```

Defined in: packages/rx-model/dist/entity-table/interfaces.d.ts:56

目标行索引

---

### value \{#value\}

```ts
value: unknown;
```

Defined in: packages/rx-model/dist/entity-table/interfaces.d.ts:58

待写入的值
