# createDevToolsAiaoRxDatabaseProvider()

```ts
function createDevToolsAiaoRxDatabaseProvider(ports): DevToolsAiaoRxDatabaseProvider;
```

Defined in: [rx-devtools/src/rx/database-provider.ts:164](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/rx/database-provider.ts#L164)

建一个 AiaoRx `database` provider。

## Parameters

| Parameter | Type                                                                                                        | Description                                                    |
| --------- | ----------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `ports`   | [`DevToolsAiaoRxDatabaseProviderPorts`](/api/rx-devtools/interfaces/DevToolsAiaoRxDatabaseProviderPorts.md) | AiaoRx 实例入口、元数据读取函数、显示用 runtime 与事件推送口。 |

## Returns

[`DevToolsAiaoRxDatabaseProvider`](/api/rx-devtools/interfaces/DevToolsAiaoRxDatabaseProvider.md)

可直接装进 `DevToolsProviderRegistry` 的 provider。
