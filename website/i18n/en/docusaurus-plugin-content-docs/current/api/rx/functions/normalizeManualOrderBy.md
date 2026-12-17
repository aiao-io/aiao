# normalizeManualOrderBy()

```ts
function normalizeManualOrderBy<O>(metadata, options): O;
```

Defined in: [rx/src/sortable/sortable.utils.ts:77](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sortable/sortable.utils.ts#L77)

给手动排序实体的查询补上默认排序

## Type Parameters

| Type Parameter                                       |
| ---------------------------------------------------- |
| <a id="type-parameter-o"></a> `O` _extends_ `object` |

## Parameters

| Parameter  | Type                                                                                      | Description                  |
| ---------- | ----------------------------------------------------------------------------------------- | ---------------------------- |
| `metadata` | `Pick`&lt;[`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md), `"manualOrder"`&gt; | 实体元数据                   |
| `options`  | `O`                                                                                       | 调用方的查询选项，不会被改写 |

## Returns

`O`

未给 `orderBy`（或给了空数组）时补成 `[分组字段… asc, sortOrder asc, id asc]` 的新对象；
其余情况原样返回

## Remarks

调用方显式给出的排序原样尊重，不追加、不改写。空数组按「没给」处理：它表达的是「不关心顺序」，
而活查询的增量合并只在 `orderBy` 非空时重排，留空会让拖拽后的列表不换位。
分组字段排在前面，同组的行因此连续；NULL 组在两端 SQL 与内存比较里都排在最前。
返回的对象要同时交给 runner 与 `createTask`——缓存键与合并选项都得是归一化后的那份。
