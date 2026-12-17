# DevToolsFilesProviderWithSource

Defined in: [rx-devtools/src/native/native-files-provider.ts:116](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/native/native-files-provider.ts#L116)

同时具备出站字节源与入站落盘口的 `files` provider。

## Extends

- [`DevToolsProvider`](/api/rx-devtools/interfaces/DevToolsProvider.md)

## Extended by

- [`DevToolsNativeFilesProvider`](/api/rx-devtools/interfaces/DevToolsNativeFilesProvider.md)

## Properties

### descriptor \{#descriptor\}

```ts
readonly descriptor: DevToolsProviderDescriptor;
```

Defined in: [rx-devtools/src/provider/types.ts:174](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/provider/types.ts#L174)

本 provider 的声明；授权矩阵的第二层直接读它。

#### Inherited from

[`DevToolsProvider`](/api/rx-devtools/interfaces/DevToolsProvider.md).[`descriptor`](/api/rx-devtools/interfaces/DevToolsProvider.md#descriptor)

## Methods

### createChunkSink() \{#createchunksink\}

```ts
createChunkSink(transferId): DevToolsChunkSink;
```

Defined in: [rx-devtools/src/native/native-files-provider.ts:124](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/native/native-files-provider.ts#L124)

取一次已登记上传的落盘接收器。

#### Parameters

| Parameter    | Type     | Description                    |
| ------------ | -------- | ------------------------------ |
| `transferId` | `string` | `upload` 请求里声明的传输 ID。 |

#### Returns

[`DevToolsChunkSink`](/api/rx-devtools/interfaces/DevToolsChunkSink.md)

该次传输的 sink。

#### Throws

该 ID 没有登记过上传时抛出——无主 sink 会把一处接线错误写成一个真实文件。

---

### createChunkSource() \{#createchunksource\}

```ts
createChunkSource(requestId): DevToolsChunkSource | undefined;
```

Defined in: [rx-devtools/src/native/native-files-provider.ts:132](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/native/native-files-provider.ts#L132)

取一次已登记下载的字节源。

#### Parameters

| Parameter   | Type     | Description            |
| ----------- | -------- | ---------------------- |
| `requestId` | `string` | `download` 请求的 ID。 |

#### Returns

[`DevToolsChunkSource`](/api/rx-devtools/interfaces/DevToolsChunkSource.md) \| `undefined`

该次下载的字节源；该 ID 没有登记过下载时为 `undefined`。

---

### invoke() \{#invoke\}

```ts
invoke(operation, params): Promise<DevToolsProviderResult>;
```

Defined in: [rx-devtools/src/provider/types.ts:188](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/provider/types.ts#L188)

执行一个操作。

#### Parameters

| Parameter   | Type      | Description                                                                                            |
| ----------- | --------- | ------------------------------------------------------------------------------------------------------ |
| `operation` | `string`  | 已授权的操作名。                                                                                       |
| `params`    | `unknown` | 已通过 wire 层通用校验、但未按操作解释的参数；实现负责领域级校验 （例如路径合法性 → `invalid_path`）。 |

#### Returns

`Promise`&lt;[`DevToolsProviderResult`](/api/rx-devtools/type-aliases/DevToolsProviderResult.md)&gt;

成功结果或已映射的错误。

#### Remarks

调用方保证 `operation` 已经通过三层授权，因此实现**不再**做权限判断——
两处判断迟早会漂移，而漂移的表现是某一处悄悄放宽。

#### Inherited from

[`DevToolsProvider`](/api/rx-devtools/interfaces/DevToolsProvider.md).[`invoke`](/api/rx-devtools/interfaces/DevToolsProvider.md#invoke)
