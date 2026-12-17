# PendingWrite

Defined in: [rx-model/src/entity-table/interfaces.ts:58](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/interfaces.ts#L58)

剪贴板/批量写入的待提交操作

## Properties

### col \{#col\}

```ts
col: number;
```

Defined in: [rx-model/src/entity-table/interfaces.ts:60](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/interfaces.ts#L60)

目标列索引

---

### field \{#field\}

```ts
field: string;
```

Defined in: [rx-model/src/entity-table/interfaces.ts:66](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/interfaces.ts#L66)

目标列字段名

---

### record \{#record\}

```ts
record: EntityTableRecord;
```

Defined in: [rx-model/src/entity-table/interfaces.ts:68](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/interfaces.ts#L68)

目标行记录快照（写入时刻）

---

### row \{#row\}

```ts
row: number;
```

Defined in: [rx-model/src/entity-table/interfaces.ts:62](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/interfaces.ts#L62)

目标行索引

---

### value \{#value\}

```ts
value: unknown;
```

Defined in: [rx-model/src/entity-table/interfaces.ts:64](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/interfaces.ts#L64)

待写入的值
