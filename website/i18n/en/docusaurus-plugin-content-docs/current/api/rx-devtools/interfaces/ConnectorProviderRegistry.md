# ConnectorProviderRegistry

Defined in: [rx-devtools/src/connector-providers.ts:157](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/connector-providers.ts#L157)

页内装配出来的 registry。

## Remarks

比 [DevToolsProviderRegistry](/api/rx-devtools/interfaces/DevToolsProviderRegistry.md) 多一个 [dispose](#dispose)：`database` provider 会在 AiaoRx 实例上
挂 25 个事件监听，只拆端点不拆订阅的话，被替换掉的实例会因为监听器还在而无法回收。

## Extends

- [`DevToolsProviderRegistry`](/api/rx-devtools/interfaces/DevToolsProviderRegistry.md)

## Properties

### descriptors \{#descriptors\}

```ts
readonly descriptors: readonly DevToolsProviderDescriptor[];
```

Defined in: [rx-devtools/src/v2/endpoint.ts:61](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/endpoint.ts#L61)

本 session 存在的 provider 声明；顺序即 wire 上的顺序。

#### Inherited from

[`DevToolsProviderRegistry`](/api/rx-devtools/interfaces/DevToolsProviderRegistry.md).[`descriptors`](/api/rx-devtools/interfaces/DevToolsProviderRegistry.md#descriptors)

## Methods

### createChunkSink() \{#createchunksink\}

```ts
createChunkSink(name): DevToolsChunkSink;
```

Defined in: [rx-devtools/src/v2/endpoint.ts:71](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/endpoint.ts#L71)

为一次传输开一个分块落盘接收器；只有合法 COMPLETE 会 commit。

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `name`    | `string` |

#### Returns

[`DevToolsChunkSink`](/api/rx-devtools/interfaces/DevToolsChunkSink.md)

#### Inherited from

[`DevToolsProviderRegistry`](/api/rx-devtools/interfaces/DevToolsProviderRegistry.md).[`createChunkSink`](/api/rx-devtools/interfaces/DevToolsProviderRegistry.md#createchunksink)

---

### createChunkSource() \{#createchunksource\}

```ts
createChunkSource(requestId): DevToolsChunkSource | undefined;
```

Defined in: [rx-devtools/src/v2/endpoint.ts:87](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/endpoint.ts#L87)

为一次已成功的 `files.download` 开一个字节来源。

#### Parameters

| Parameter   | Type     | Description                 |
| ----------- | -------- | --------------------------- |
| `requestId` | `string` | 触发这次下载的 REQUEST ID。 |

#### Returns

[`DevToolsChunkSource`](/api/rx-devtools/interfaces/DevToolsChunkSource.md) \| `undefined`

要送上 wire 的字节来源，或 `undefined`。

#### Remarks

返回 `undefined` 的含义是**字节已在源侧交付**（浏览器 OPFS 由页面自己保存，见
`browser/opfs-files-provider.ts` 模块头第 2 条），而不是「这个 provider 不支持下载」——
后者在 descriptor 的 `operations` 里就已经说清楚了，授权层会先一步拦下，轮不到这里表达。
两者共用一个空值会让「没接线」和「有意不流式」在端点看来完全一样。

用 `requestId` 而不是另铸一个 ID 作键：provider 认回「我刚答应下载的那个文件」唯一可靠的
依据就是那次调用本身，而 transferId 此刻还不存在（它由端点在本方法返回之后才铸造）。

#### Inherited from

[`DevToolsProviderRegistry`](/api/rx-devtools/interfaces/DevToolsProviderRegistry.md).[`createChunkSource`](/api/rx-devtools/interfaces/DevToolsProviderRegistry.md#createchunksource)

---

### dispose() \{#dispose\}

```ts
dispose(): void;
```

Defined in: [rx-devtools/src/connector-providers.ts:159](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/connector-providers.ts#L159)

回收本次装配持有的全部订阅；幂等。

#### Returns

`void`

---

### provider() \{#provider\}

```ts
provider(domain): DevToolsProvider;
```

Defined in: [rx-devtools/src/v2/endpoint.ts:69](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/endpoint.ts#L69)

取某个领域的 provider。

#### Parameters

| Parameter | Type                                      |
| --------- | ----------------------------------------- |
| `domain`  | `"database"` \| `"files"` \| `"settings"` |

#### Returns

[`DevToolsProvider`](/api/rx-devtools/interfaces/DevToolsProvider.md)

#### Remarks

不返回 `undefined`：领域不可用由 provider 自己答 `provider_unavailable`，
「领域缺席」则在授权层就以 `provider_unsupported` 拦下，两者不能混成一个空值。

#### Inherited from

[`DevToolsProviderRegistry`](/api/rx-devtools/interfaces/DevToolsProviderRegistry.md).[`provider`](/api/rx-devtools/interfaces/DevToolsProviderRegistry.md#provider)
