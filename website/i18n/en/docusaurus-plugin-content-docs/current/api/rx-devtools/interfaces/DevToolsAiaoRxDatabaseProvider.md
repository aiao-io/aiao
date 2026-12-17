# DevToolsAiaoRxDatabaseProvider

Defined in: [rx-devtools/src/rx/database-provider.ts:96](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/rx/database-provider.ts#L96)

`database` provider；额外暴露订阅回收入口。

## Extends

- [`DevToolsProvider`](/api/rx-devtools/interfaces/DevToolsProvider.md)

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

### dispose() \{#dispose\}

```ts
dispose(): void;
```

Defined in: [rx-devtools/src/rx/database-provider.ts:106](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/rx/database-provider.ts#L106)

摘掉全部 AiaoRx 事件监听，并关闭事件转发（之后要再收事件须重新调用 `events`）。

#### Returns

`void`

#### Remarks

幂等。session 结束与连接器 `disconnect()` 都会调用它；
不回收的话，实例会因为监听器还在而无法回收。
运行期换实例不必调用它：旧实例上的监听在换绑时就已摘掉，见
[DevToolsAiaoRxDatabaseProviderPorts.getAiaoRx](/api/rx-devtools/interfaces/DevToolsAiaoRxDatabaseProviderPorts.md#getaiaorx)。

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
