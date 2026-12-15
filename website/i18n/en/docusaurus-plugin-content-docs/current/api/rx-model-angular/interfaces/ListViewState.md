# ListViewState

Defined in: packages/rx-model/dist/entity-list/list-view.d.ts:7

实体列表的字段配置、查询排序与单字段分组。

## Properties

### fieldOrder \{#fieldorder\}

```ts
fieldOrder: string[];
```

Defined in: packages/rx-model/dist/entity-list/list-view.d.ts:9

用户指定的字段顺序，其余字段按模型声明顺序追加。

---

### groupBy \{#groupby\}

```ts
groupBy: string | null;
```

Defined in: packages/rx-model/dist/entity-list/list-view.d.ts:15

分组字段，空值表示平铺展示。

---

### hiddenFields \{#hiddenfields\}

```ts
hiddenFields: string[];
```

Defined in: packages/rx-model/dist/entity-list/list-view.d.ts:11

隐藏的数据字段，操作列与选择列始终保留。

---

### sorts \{#sorts\}

```ts
sorts: (OrderBy < string) > [];
```

Defined in: packages/rx-model/dist/entity-list/list-view.d.ts:13

按优先级排列的查询排序规则。
