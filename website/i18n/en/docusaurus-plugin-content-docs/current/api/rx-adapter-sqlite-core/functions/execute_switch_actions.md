# execute_switch_actions()

```ts
function execute_switch_actions(adapter, switchAction, disableTriggers?, localChanges?): Promise<void>;
```

Defined in: [rx-adapter-sqlite-core/src/version/execute\_switch\_actions.ts:87](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/version/execute_switch_actions.ts#L87)

执行 SwitchVersionSqlResult 中的 SQL 操作并发送事件

## Parameters

| Parameter          | Type                                                                                         | Default value | Description                                               |
| ------------------ | -------------------------------------------------------------------------------------------- | ------------- | --------------------------------------------------------- |
| `adapter`          | [`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-core/classes/AiaoRxAdapterSqliteBase.md)  | `undefined`   | SQLite adapter 实例                                       |
| `switchAction`     | [`SwitchVersionSqlResult`](/api/rx-adapter-sqlite-core/interfaces/SwitchVersionSqlResult.md) | `undefined`   | 已转换的 SQL 操作集合                                     |
| `disableTriggers?` | `boolean`                                                                                    | `false`       | 是否禁用触发器（用于 pull 等操作，避免创建 AiaoRxChange） |
| `localChanges?`    | `Omit`&lt;[`AiaoRxChange`](/api/rx/classes/AiaoRxChange.md), `"id"`&gt;[]                    | `undefined`   | pull 场景下需要记录到 AiaoRxChange 表的变更               |

## Returns

`Promise`&lt;`void`&gt;
