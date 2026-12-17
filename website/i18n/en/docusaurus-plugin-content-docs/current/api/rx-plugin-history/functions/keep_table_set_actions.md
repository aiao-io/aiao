# keep_table_set_actions()

```ts
function keep_table_set_actions(rx, actions, tableSet): SwitchVersionActions;
```

Defined in: [rx-plugin-history/src/table-set-scope.ts:52](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/table-set-scope.ts#L52)

**`Internal`**

增量只留这套表管的实体，判定见 table\_set\_scope。

## Parameters

| Parameter  | Type                                                                 | Description        |
| ---------- | -------------------------------------------------------------------- | ------------------ |
| `rx`       | [`AiaoRx`](/api/rx/classes/AiaoRx.md)                                | 实例               |
| `actions`  | [`SwitchVersionActions`](/api/rx/interfaces/SwitchVersionActions.md) | 切分支或播种的增量 |
| `tableSet` | [`WorktreeTableSet`](/api/rx/classes/WorktreeTableSet.md)            | 要落进去的那套表   |

## Returns

[`SwitchVersionActions`](/api/rx/interfaces/SwitchVersionActions.md)

主表集原样返回；影子表集只含成员实体
