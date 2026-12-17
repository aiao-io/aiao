# inDriftScope()

```ts
function inDriftScope(name): boolean;
```

Defined in: [rx/src/system/constraint-drift.ts:78](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/constraint-drift.ts#L78)

是否在比对范围内（`ck_` / `uq_` / `ex_` 起头）。

## Parameters

| Parameter | Type     |
| --------- | -------- |
| `name`    | `string` |

## Returns

`boolean`

## Remarks

适配器读目录时按对象类别用**各自的**前缀过滤（表 SQL 里的命名约束只认 `ck_`、索引只认 `uq_`、
触发器只认 `ex_`），本函数回答的是「这个名字归不归漂移检查管」。
