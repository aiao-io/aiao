# dispatch_switch_events()

```ts
function dispatch_switch_events(adapter, switchAction, tableSet?): Promise<void>;
```

Defined in: [rx-adapter-sqlite-core/src/version/execute\_switch\_actions.ts:140](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/version/execute_switch_actions.ts#L140)

发送 switch 操作对应的本地事件

## Parameters

| Parameter      | Type                                                                                         | Default value      | Description                                                                         |
| -------------- | -------------------------------------------------------------------------------------------- | ------------------ | ----------------------------------------------------------------------------------- |
| `adapter`      | [`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-core/classes/AiaoRxAdapterSqliteBase.md)  | `undefined`        | SQLite 适配器                                                                       |
| `switchAction` | [`SwitchVersionSqlResult`](/api/rx-adapter-sqlite-core/interfaces/SwitchVersionSqlResult.md) | `undefined`        | 已执行的切换 SQL                                                                    |
| `tableSet?`    | [`WorktreeTableSet`](/api/rx/classes/WorktreeTableSet.md)                                    | `adapter.tableSet` | 这批写落在哪套表上，缺省是派发时本实例挂的那套；事件按它打上表集标记（US-314 B2.3） |

## Returns

`Promise`&lt;`void`&gt;
