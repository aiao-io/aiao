# ListViewState

Defined in: [rx-model/src/entity-list/list-view.ts:9](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/list-view.ts#L9)

实体列表的字段配置、查询排序与单字段分组。

## Properties

### fieldOrder \{#fieldorder\}

```ts
fieldOrder: string[];
```

Defined in: [rx-model/src/entity-list/list-view.ts:11](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/list-view.ts#L11)

用户指定的字段顺序，其余字段按模型声明顺序追加。

---

### groupBy \{#groupby\}

```ts
groupBy: string | null;
```

Defined in: [rx-model/src/entity-list/list-view.ts:17](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/list-view.ts#L17)

分组字段，空值表示平铺展示。

---

### hiddenFields \{#hiddenfields\}

```ts
hiddenFields: string[];
```

Defined in: [rx-model/src/entity-list/list-view.ts:13](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/list-view.ts#L13)

隐藏的数据字段，操作列与选择列始终保留。

---

### sorts \{#sorts\}

```ts
sorts: (OrderBy < string) > [];
```

Defined in: [rx-model/src/entity-list/list-view.ts:15](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/list-view.ts#L15)

按优先级排列的查询排序规则。
