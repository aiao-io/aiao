# createConnectorProviders()

```ts
function createConnectorProviders(ports?): ConnectorProviderRegistry;
```

Defined in: [rx-devtools/src/connector-providers.ts:173](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/connector-providers.ts#L173)

按本页实际具备的能力装配 provider 接缝。

## Parameters

| Parameter | Type                                                                              | Description          |
| --------- | --------------------------------------------------------------------------------- | -------------------- |
| `ports?`  | [`ConnectorProviderPorts`](/api/rx-devtools/interfaces/ConnectorProviderPorts.md) | 本页可用的宿主入口。 |

## Returns

[`ConnectorProviderRegistry`](/api/rx-devtools/interfaces/ConnectorProviderRegistry.md)

可直接交给 v2 端点的 registry，外加一个订阅回收入口。

## Remarks

`provider()` 与 `createChunkSink()` 对未装配的领域**抛错**而不是返回一个「什么都不支持」
的替身：替身会把一处接线错误变成一条看起来正常的协议应答，而这里需要它立刻炸出来。
未装配的领域在授权层就已经被 descriptor 集拦下，抛错在结构上不可达。
